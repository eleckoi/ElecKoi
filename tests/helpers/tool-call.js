/** Dispatch one fixture call through the current executor's complete batch contract. */
export async function executeToolCall(tools, { callId, name, arguments: args, ...context }) {
  const modelSelection = context.agent?.model?.current()
  const toolSet = modelSelection ? await tools.resolve({ agent: context.agent, modelSelection, signal: context.signal }) : undefined
  try {
    const batch = await tools.execute({ ...context, ...(toolSet ? { toolSet } : {}), calls: [{ type: 'tool-call', id: callId, name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args) }] })
    return batch.results[0].result
  } finally { toolSet?.dispose() }
}

let replyCallCount = 0

export function roleplayReplyArguments(replies) {
  const bodies = new Map()
  for (const { name, text } of replies) bodies.set(name, bodies.has(name) ? bodies.get(name) + '\n\n' + text : text)
  return Object.fromEntries([...bodies].flatMap(([name, text], index) => [
    [`speaker_${index + 1}`, name], [`content_${index + 1}`, text],
  ]))
}

export async function* streamRoleplayReply(textOrBlocks, request) {
  const replies = Array.isArray(textOrBlocks) ? textOrBlocks : (() => {
    const tool = request.tools.find(tool => tool.name === 'eleckoi_roleplay_reply')
    const list = /Eligible speakers for this turn: (\[.*?\])\. One-speaker example:/u.exec(tool?.description ?? '')
    const names = list ? JSON.parse(list[1]) : []
    if (names.length !== 1) throw new Error('Synthetic reply requires a single advertised speaker')
    return [{ name: names[0], text: textOrBlocks }]
  })()
  const index = 0
  const block = { type: 'tool-call', id: 'synthetic-roleplay-' + ++replyCallCount, name: 'eleckoi_roleplay_reply',
    arguments: JSON.stringify(roleplayReplyArguments(replies)) }
  yield { type: 'block-start', index, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments }
  yield { type: 'block-end', index, block }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}
