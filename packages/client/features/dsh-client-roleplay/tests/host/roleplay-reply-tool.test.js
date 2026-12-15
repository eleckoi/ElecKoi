import { Context } from '@deepseek-ai/cordis'
import { AgentRegistry } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { defineTool, ToolRuntime } from '@deepseek-ai/dsh-tools'
import { roleplayReplyMessages } from '@eleckoi/dsh-product-api'
import { captureSerializedRequest } from '../../../../../../tests/helpers/captureModelRequest.js'
import { officialChatFixture } from '../../../../../../tests/helpers/officialTrajectory.js'
import { afterEach, expect, it } from 'vitest'
import { installRoleplayReply, ROLEPLAY_OUTPUT_EVENT, ROLEPLAY_REPLY_GROUP_ID, ROLEPLAY_REPLY_TOOL } from '../../src/host/roleplay-reply-tool.mjs'
import { conversationPreviewProjection } from '../../src/host/conversation-preview.mjs'
import { projectRoleplayDialogue } from '../../src/host/conversation-context.mjs'
import { RoleplayReplyTransforms } from '../../src/host/roleplay-reply-transforms.mjs'

let ctx
afterEach(async () => { await ctx?.fiber.dispose() })

const cast = [{ id: 'speaker-a', name: '合成角色甲' }, { id: 'searcher', name: 'ScenePartner' }]

async function runTurn(responses, enabled = true, readCast = () => cast, collaboration = false, registerTransforms) {
  let requests = 0
  const frames = [], modelInputs = [], advertisedTools = [], replySchemas = [], rawReplies = []
  class Adapter extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id } }
    async *stream(options) {
      modelInputs.push(options.messages)
      advertisedTools.push(options.tools.map(tool => tool.name))
      replySchemas.push(options.tools.find(tool => tool.name === ROLEPLAY_REPLY_TOOL))
      const next = responses[requests++]
      const response = typeof next === 'function' ? next(options) : next
      if (response === undefined) throw new Error('Unexpected extra request')
      const blocks = typeof response === 'string' ? [{ type: 'text', text: response }] : [
        ...(response.body ? [{ type: 'text', text: response.body }] : []),
        { type: 'tool-call', id: `call-${requests}`, name: response.tool ?? (response.lookup ? 'lookup_scene' : ROLEPLAY_REPLY_TOOL),
          arguments: JSON.stringify(response.fields ?? {}) }
      ]
      for (const [index, block] of blocks.entries()) {
        yield { type: 'block-start', index, blockType: block.type }
        if (block.type === 'tool-call') yield { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments }
        else yield { type: 'text-delta', index, text: block.text }
        yield { type: 'block-end', index, block }
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx = new Context()
  if (registerTransforms) {
    const transforms = new RoleplayReplyTransforms(ctx)
    ctx.provide('eleckoiRoleplayReplyTransforms', transforms)
    ctx.provide('eleckoiRuntimeContexts', { get: () => ({ conversationId: 'synthetic-reply-conversation' }) })
    registerTransforms(transforms)
  }
  for (const plugin of [LlmRuntime, SessionStore, PersistedSessionData, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry]) await ctx.plugin(plugin)
  await ctx.sessionProjections.register(conversationPreviewProjection)
  await ctx.plugin(AgentLoop)
  ctx.llm.registerAdapter(['synthetic'], new Adapter())
  const { agent } = await ctx.agents.create({ sessionId: SessionId('synthetic-roleplay-reply'), agentOptions: { provider: 'synthetic', model: 'synthetic' } })
  ctx.on('agent/assistant-stream', ({ frame }) => frames.push(frame))
  const disabledToolGroupIds = [
    ...(enabled ? [] : [ROLEPLAY_REPLY_GROUP_ID]),
    ...(collaboration ? [] : ['builtin:collaboration']),
  ]
  const replyEnabled = () => !disabledToolGroupIds.includes(ROLEPLAY_REPLY_GROUP_ID)
  installRoleplayReply(agent, replyEnabled, () => ({ cast: readCast(), characterName: '合成卡片' }))
  agent.ctx.on('tools/result', (execution, result) => {
    if (execution.name === ROLEPLAY_REPLY_TOOL && !result.isError) rawReplies.push(result.value)
  })
  agent.ctx.tools.register(defineTool({ name: 'lookup_scene', description: '读取当前设定。', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() { return '设定查阅结果' } }))
  if (collaboration) {
    for (const name of ['subagent', 'subagent_fork']) agent.ctx.tools.register(defineTool({ name, description: '派发合成子任务。', parameters: {},
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute() { return '合成子任务已完成' } }))
  }
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] }))
  await agent.whenIdle()
  const events = agent.session.snapshotEvents()
  const replySeq = events.findLast(event => event.type === ROLEPLAY_OUTPUT_EVENT)?.data.replySeq
  return { requests, frames, events, modelInputs, advertisedTools, replySchemas, rawReplies, reply: events.find(event => event.seq === replySeq),
    messages: agent.session.deriveMessages(),
    catalogPreview: ctx.sessionProjections.snapshot(agent.session).values.eleckoiConversationPreview,
    outcome: events.findLast(event => event.type === 'turn/end')?.data.reason }
}

it('commits one call containing outer strings and ends the turn without another model request', async () => {
  const text = '他说 "开始。"\n\n路径 C:\\新目录。'
  const { requests, frames, reply, events, outcome, replySchemas, catalogPreview } = await runTurn(
    [{ fields: { speaker_1: '合成角色甲', content_1: text } }], true, () => cast.slice(0, 1))
  expect(requests).toBe(1)
  expect(outcome).toEqual({ kind: 'completed' })
  expect(replySchemas[0].parameters.properties).toMatchObject({ speaker_1: { type: 'string' }, content_1: { type: 'string' } })
  expect(Object.keys(replySchemas[0].parameters.properties)).toEqual(['speaker_1', 'content_1'])
  expect(replySchemas[0].description).toContain('Eligible speakers for this turn: ["合成角色甲"].')
  expect(frames.some(frame => frame.chunk?.type === 'tool-call-delta')).toBe(true)
  const results = events.filter(event => event.type === 'tool/result')
  expect(results).toHaveLength(1)
  expect(results[0].data.meta.speakers).toEqual([{ kind: 'speech', speakerId: 'speaker-a', speakerName: '合成角色甲', field: 'content_1' }])
  expect(roleplayReplyMessages(events)).toMatchObject([{ content: '合成角色甲：' + text, event: { data: { toolBacked: true, replySeq: reply.seq } } }])
  expect(catalogPreview).toBe(text)
  expect(reply.data.step).toBe(results[0].data.step)
  const official = officialChatFixture().replace(events)
  const tail = [...official.nodes.values()].find(node => node.kind === 'turn-tail')
  expect(tail.data.turn).toBe(reply.data.turn)
})

it.each(['assistant', 'reply-tool'])('processes the complete %s reply before DSH saves it', async source => {
  const original = '原始正文'
  const reply = source === 'assistant' ? original : {
    fields: { speaker_1: '合成角色甲', content_1: original, speaker_2: 'ScenePartner', content_2: '第二段' }
  }
  const observed = []
  const { events, frames, outcome } = await runTurn([{ lookup: true, body: '工具查找说明' }, reply],
    true, () => cast, false, transforms => {
      transforms.register({ id: 'final', order: 30, transform(parts, context) {
        observed.push({ source: context.source, texts: parts.map(part => part.text), speakers: parts.map(part => part.speaker) })
        return parts.map(part => part.text + '！')
      } })
      transforms.register({ id: 'invalid', order: 20, transform: () => [] })
      transforms.register({ id: 'first', order: 10, async transform(parts) {
        await Promise.resolve()
        return parts.map(part => '已润色：' + part.text)
      } })
    })
  expect(observed).toEqual(source === 'assistant'
    ? [{ source, texts: ['已润色：原始正文'], speakers: [undefined] }]
    : [{ source, texts: ['已润色：原始正文', '已润色：第二段'], speakers: ['合成角色甲', 'ScenePartner'] }])
  expect(outcome.kind).toBe('completed')
  const saved = events.filter(event => event.type === 'assistant/message')
  expect(saved[0].data.message.content).toContainEqual({ type: 'text', text: '工具查找说明' })
  const last = saved.at(-1).data.message.content[0]
  expect(source === 'assistant' ? last.text : JSON.parse(last.arguments).content_1).toBe('已润色：原始正文！')
  expect(roleplayReplyMessages(events)[0].content).toContain('已润色：原始正文！')
  const attempt = frames.find(frame => frame.type === 'start' && frame.step === 2)
  const liveChunks = frames.filter(frame => frame.type === 'chunk' && frame.attemptId === attempt.attemptId).map(frame => frame.chunk)
  expect(liveChunks.some(chunk => (chunk.text ?? chunk.argumentsDelta)?.includes(original))).toBe(true)
  expect(liveChunks.findLast(chunk => chunk.type === 'block-end').block).toEqual(last)
})

it.each(['合成来客 · "夜间模式"', 'frames'])('retries unnumbered speaker/content arguments from the example for %s', async name => {
  const text = '她向里看了一眼。\n\n<status>门口</status>'
  const { events, outcome, requests, replySchemas } = await runTurn([
    { fields: { speaker: name, content: text } },
    ({ messages }) => {
      const result = messages.findLast(message => message.role === 'tool')
      expect(result).toMatchObject({ isError: true })
      const errorText = result.content.find(block => block.type === 'text').text
      expect(errorText).toContain('请在至少一个角色字段填写正文。')
      expect(errorText).toContain('When calling eleckoi_roleplay_reply')
      expect(errorText).toContain('speaker_1 first, then content_1')
      expect(errorText).toContain('Finish writing the full speaker name before starting the matching content field.')
      expect(errorText).toContain(`Eligible speakers for this turn: ${JSON.stringify([name])}.`)
      const example = JSON.parse(errorText.split('One-speaker example: ')[1])
      expect(Object.keys(example)).toEqual(['speaker_1', 'content_1'])
      expect(example.speaker_1).toBe(name)
      return { fields: { ...example, content_1: text } }
    },
  ], true, () => [{ id: 'visitor', name }])
  expect(requests).toBe(2)
  expect(outcome).toEqual({ kind: 'completed' })
  expect(replySchemas[0].description).toContain(`One-speaker example: ${JSON.stringify({ speaker_1: name, content_1: 'Your complete reply text here.' })}`)
  expect(events.filter(event => event.type === 'tool/result').map(event => event.data.message.isError)).toEqual([true, false])
  expect(roleplayReplyMessages(events)).toMatchObject([{ blocks: [{ speakerId: 'visitor', speakerName: name, text }] }])
})

it('advertises the field order but accepts reversed JSON keys and keeps the numbered speaking order', async () => {
  const first = '```js\nconst path = "fixture\\\\test";\n```'
  const second = '<panel-data>{"status":"准备好了"}</panel-data>\n\n<div class="speech">我来按回放。</div>'
  const { replySchemas, events, advertisedTools, requests, messages, modelInputs, catalogPreview } = await runTurn([
    { fields: { content_2: second, speaker_2: '合成角色甲', content_1: first, speaker_1: 'ScenePartner' } }
  ], true, () => [...cast, { name: '未出场角色', id: 'absent' }])
  expect(requests).toBe(1)
  expect(advertisedTools[0].filter(name => name === ROLEPLAY_REPLY_TOOL)).toEqual([ROLEPLAY_REPLY_TOOL])
  expect(replySchemas[0].description).toMatch(/^Submit the complete roleplay reply\./)
  expect(replySchemas[0].description).toContain('Eligible speakers for this turn: ["合成角色甲","ScenePartner","未出场角色"].')
  expect(replySchemas[0].description).toContain('One-speaker example: {"speaker_1":"ELIGIBLE_SPEAKER_NAME","content_1":"Your complete reply text here."}')
  expect(replySchemas[0].description).toContain('The reply body can be in any format.')
  expect(replySchemas[0].description).toContain('Follow the setting library and the user’s instructions.')
  expect(replySchemas[0].description).toContain('Include any required status bars, panels, or other custom sections in the reply fields.')
  expect(replySchemas[0].description).toContain('Preserve the required formatting, markers, and placement.')
  expect(Object.keys(replySchemas[0].parameters.properties)).toEqual(['speaker_1', 'content_1', 'speaker_2', 'content_2', 'speaker_3', 'content_3'])
  const wire = await captureSerializedRequest('deepseek_messages', { messages: modelInputs[0], tools: replySchemas })
  const wireTool = wire.tools.find(tool => tool.name === ROLEPLAY_REPLY_TOOL)
  expect(wireTool.description).toContain('When calling eleckoi_roleplay_reply')
  expect(wireTool.description).toContain('speaker_1 first, then content_1')
  expect(wireTool.description).toContain('Finish writing the full speaker name before starting the matching content field.')
  expect(wireTool.description).toContain('speaker_2, then content_2')
  expect(wireTool.input_schema.properties.speaker_1.description).toContain('before content_1')
  expect(wireTool.input_schema.properties.content_2.description).toContain('after speaker_2')
  const replies = roleplayReplyMessages(events)
  const text = 'ScenePartner：' + first + '\n\n合成角色甲：' + second
  expect(replies).toMatchObject([{ content: text, blocks: [{ speakerId: 'searcher', text: first }, { speakerId: 'speaker-a', text: second }] }])
  expect(projectRoleplayDialogue(messages, replies).filter(message => message.role === 'assistant').flatMap(message => message.content))
    .toEqual([{ type: 'text', text }])
  expect(projectRoleplayDialogue(messages, replies).some(message => message.role === 'tool')).toBe(false)
  expect(catalogPreview).toBe(first + '\n\n' + second)
})

it.each(['合成角色123', '合成角色"小队长"', '合成角色"小队长""', '合成角色""'])('refreshes the roster and preserves role name %s in a well-formed call', async name => {
  let roster = cast.slice(0, 1)
  const { replySchemas, events } = await runTurn([{ lookup: true }, { fields: { speaker_1: name, content_1: '角色发言。' } }], true,
    () => {
      const current = roster
      roster = [{ id: 'new', name }]
      return current
    })
  expect(Object.keys(replySchemas[0].parameters.properties)).toEqual(['speaker_1', 'content_1'])
  expect(replySchemas[0].description).toContain(`Eligible speakers for this turn: ${JSON.stringify([name])}.`)
  expect(roleplayReplyMessages(events)).toMatchObject([{ content: name + '：角色发言。',
    blocks: [{ speakerId: 'new', speakerName: name, text: '角色发言。' }],
    processMessageIds: events.filter(event => ['assistant/message', 'tool/result'].includes(event.type)).map(event => event.data.message.id),
  }])
})

it.each([
  { speaker_2: '合成角色甲', content_2: '跳了编号。' },
  { speaker_1: '合成角色甲', content_1: '有效正文。', speaker_2: 'ScenePartner' },
  { speaker_1: '阵容外角色', content_1: '正文。' },
  { speaker_1: '合成角色甲', content_1: '有效正文。', extra: '未声明的正文。' },
])('rejects the entire submission with invalid numbered arguments (%j)', async fields => {
  const { events } = await runTurn([{ fields }, ''])
  expect(events.find(event => event.type === 'tool/result')?.data.message.isError).toBe(true)
  expect(roleplayReplyMessages(events)).toEqual([])
})

it.each([false, true])('uses only the final assistant text after a lookup (collaboration enabled=%s)', async collaboration => {
  const text = '合成角色正文。'
  const { requests, reply, outcome, events, messages, catalogPreview } = await runTurn(
    [{ lookup: true, body: '早先的查找说明。' }, text], true, () => cast, collaboration)
  expect(requests).toBe(2)
  expect(outcome).toEqual({ kind: 'completed' })
  const assistant = events.findLast(event => event.type === 'assistant/message')
  expect(assistant.data.message.content).toEqual([{ type: 'text', text }])
  expect(reply).toBe(assistant)
  const replies = roleplayReplyMessages(events)
  expect(replies).toMatchObject([{ addressSeq: assistant.seq, content: text, blocks: [], event: { data: { directReply: true } } }])
  expect(projectRoleplayDialogue(messages, replies).filter(message => message.role === 'assistant').map(message => message.content))
    .toEqual([[{ type: 'text', text }]])
  expect(catalogPreview).toBe(text)
  expect(events.filter(event => event.type === 'tool/result')).toHaveLength(1)
  const official = officialChatFixture().replace(events)
  expect([...official.nodes.values()].find(node => node.kind === 'turn-tail').data.closing.finalNode.seq).toBe(assistant.seq)
})

it.each([{ tool: 'subagent' }, { tool: 'subagent_fork' }, { fields: {} }])('keeps ordinary text in the trace after a subagent or invalid reply call (%j)', async call => {
  const text = '合成调度总结。'
  const { reply, outcome, events, catalogPreview } = await runTurn([call, text], true, () => cast, true)
  expect(outcome).toEqual({ kind: 'completed' })
  expect(events.findLast(event => event.type === 'assistant/message').data.message.content).toContainEqual({ type: 'text', text })
  expect(reply).toBeUndefined()
  expect(roleplayReplyMessages(events)).toEqual([])
  expect(catalogPreview).toBe('你好')
})

it('accepts a natural stop without a visible reply when only an earlier step has text', async () => {
  const { requests, reply, outcome } = await runTurn([{ lookup: true, body: '查找说明' }, ''])
  expect(requests).toBe(2)
  expect(reply).toBeUndefined()
  expect(outcome).toEqual({ kind: 'completed' })
})

it('withholds the disabled tool and lets the normal loop complete without a visible reply', async () => {
  const { reply, outcome, advertisedTools } = await runTurn([{ lookup: true }, '普通文本'], false)
  expect(advertisedTools).toEqual([['lookup_scene'], ['lookup_scene']])
  expect(reply).toBeUndefined()
  expect(outcome).toEqual({ kind: 'completed' })
})
