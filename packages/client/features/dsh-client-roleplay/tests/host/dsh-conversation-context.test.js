import { runtimeContextsFor } from '../../../../../../tests/helpers/runtime-contexts.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DELEGATED_REPLY_NOTICE, delegatedReplyNoticeText } from '../../src/host/roleplay-reply-tool.mjs'
import { HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID } from '../../../../../shared/src/contracts/presets/builtIns'

import {
  installConversationContext,
  finalizeConversationRequest,
  projectRequestInput,
  projectCurrentUserPrompt,
  projectRequestMessages,
  prependOpeningHistory,

  requestContextItems,
  requestProjectionPlan,
  requestProjectionSnapshot,
  renderRuntimeContext,
  settingInjections,
  visibleDialogueHistory
} from '../../../../../../apps/desktop/resources/dsh/conversation-context.mjs'

function text(message) {
  return message.content.filter((part) => part.type === 'text').map((part) => part.text).join('')
}

function context(entries, promptPositions = []) {
  return {
    history: [],
    settingLibrary: { entries, promptPositions }
  }
}

async function requestWithTemplates(source, messages, history, state, host = {}) {
  const projection = requestProjectionSnapshot(source)
  const prepared = { messages: projectRequestInput(messages, projection, {}), plan: projection.plan,
    settingLibrary: source.settingLibrary }
  return finalizeConversationRequest(host, { id: 'synthetic-setting-request' }, { settings: { history } },
    { messages }, prepared, { isSubagent: false, readVariables: () => ({ enabled: true, state }) })
}

describe('DSH conversation context', () => {
  it('rewrites the prior fallback reply in its assistant message and retains its reasoning and identity', () => {
    const before = message('user', '上一轮输入', { kind: 'user' })
    const oldReply = { ...message('assistant', '旧兜底正文', { kind: 'model', provider: 'synthetic', model: 'synthetic' }),
      content: [{ type: 'reasoning', text: '合成思考' }, { type: 'text', text: '旧兜底正文' }] }
    const next = message('user', '本轮输入', { kind: 'user' })
    const current = { ...message('assistant', '旧兜底正文', { kind: 'model', provider: 'synthetic', model: 'synthetic' }),
      id: 'current-assistant-message' }
    const rules = [{ id: 'synthetic-rule', pattern: '/旧兜底正文/g', replacement: '改后的兜底正文', targets: ['AiOutput'], enabled: true }]
    const source = [before, oldReply, next, current]
    const output = projectRequestInput(source, requestProjectionSnapshot({ replyPromptRules: rules }), {})
    expect(output).toEqual([before, { ...oldReply, content: [oldReply.content[0], { type: 'text', text: '改后的兜底正文' }] }, next, current])
    expect(text(oldReply)).toBe('旧兜底正文')
  })

  it('rewrites delegated dialogue in the existing notice at its native position', () => {
    const previous = message('user', '上一轮输入', { kind: 'user' })
    const blocks = [{ id: 'child-body', speakerName: '合成发言角色', kind: 'speech', text: '旧正文' }]
    const notice = message('user', delegatedReplyNoticeText(blocks), { kind: DELEGATED_REPLY_NOTICE })
    const next = message('user', '本轮输入', { kind: 'user' })
    const rule = { id: 'synthetic-delegated-rule', pattern: '/旧正文/g', replacement: '改后的正文', targets: ['AiOutput'], enabled: true }
    const reply = { messageId: 'child-reply', anchorMessageId: previous.id, blocks, content: '合成发言角色：旧正文',
      event: { type: 'eleckoi/delegated-roleplay-reply', data: { status: 'complete', text: '旧正文' } } }
    const output = projectRequestInput([previous, notice, next], requestProjectionSnapshot({ replyPromptRules: [rule] }), { replies: [reply] })
    expect(output).toEqual([previous, { ...notice,
      content: [{ type: 'text', text: delegatedReplyNoticeText([{ ...blocks[0], text: '改后的正文' }]) }] }, next])
    expect(text(notice)).toContain('旧正文')
  })

  it('projects fixed and custom positions with their selected user/assistant identities', () => {
    const plan = requestProjectionPlan(context([
      setting('point-1', '第一插入点', 'insert_point_1', 1),
      { ...setting('cache', '缓存内容', null, 1), triggerMode: 'agent_tool', agentReadStrategy: 'required' },
      { ...setting('custom-before-2', '自定义二号位前', 'insert_point_2', 1), promptPositionId: 'custom-before-2', insertRole: 'assistant' },
      setting('point-2', '第二插入点', 'insert_point_2', 1),
      { ...setting('point-3', '最新输入前', 'insert_point_3', 1), insertRole: 'assistant' },
      setting('point-4', '最新输入后', 'insert_point_4', 1),
      { ...setting('point-5', '工具流程后', 'insert_point_5', 1), insertRole: 'assistant' }
    ], [{ id: 'custom-before-2', name: '二号位前扩展', anchor: 'insert_point_2', side: 'before_setting_position', order: 1 }]))
    const messages = [
      message('system', '系统指令', { kind: 'plugin:system' }),
      message('user', '历史用户', { kind: 'user' }),
      message('assistant', '历史回复', { kind: 'model', provider: 'test', model: 'test' }),
      message('user', '最新用户输入', { kind: 'user' }),
      message('assistant', '工具调用', { kind: 'model', provider: 'test', model: 'test' }),
      message('user', '工具结果', { kind: 'tool', callId: 'call-1' })
    ]

    const projected = projectRequestMessages(messages, plan)

    expect(projected.map((item) => [item.role, text(item)])).toEqual([
      ['system', '系统指令'],
      ['user', '第一插入点'],
      ['user', '[Setting #S01: cache]\n缓存内容'],
      ['assistant', '自定义二号位前'],
      ['user', '第二插入点'],
      ['user', '历史用户'],
      ['assistant', '历史回复'],
      ['assistant', '最新输入前'],
      ['user', '最新用户输入'],
      ['user', '最新输入后'],
      ['assistant', '工具调用'],
      ['user', '工具结果'],
      ['assistant', '工具流程后']
    ])
    expect(requestContextItems(projected, plan).map((item) => [
      item.order, item.role, item.kind, item.title, item.source, item.content
    ])).toEqual([
      [1, 'system', 'system', '系统提示词', 'system', '系统指令'],
      [2, 'user', 'prompt', '设定 · point-1', '设定插入点 1', '第一插入点'],
      [3, 'user', 'prompt', 'Agent 必读 · cache', '缓存设定区', '[Setting #S01: cache]\n缓存内容'],
      [4, 'assistant', 'prompt', '设定 · custom-before-2', '二号位前扩展', '自定义二号位前'],
      [5, 'user', 'prompt', '设定 · point-2', '设定插入点 2', '第二插入点'],
      [6, 'user', 'user', '用户消息', '聊天记录', '历史用户'],
      [7, 'assistant', 'assistant', '助手消息', 'test · test', '历史回复'],
      [8, 'assistant', 'prompt', '设定 · point-3', '设定插入点 3', '最新输入前'],
      [9, 'user', 'user', '用户最新输入', '本轮输入', '最新用户输入'],
      [10, 'user', 'prompt', '设定 · point-4', '设定插入点 4', '最新输入后'],
      [11, 'assistant', 'assistant', '助手消息', 'test · test', '工具调用'],
      [12, 'user', 'tool', '工具结果', '工具结果 · call-1', '工具结果'],
      [13, 'assistant', 'prompt', '设定 · point-5', '设定插入点 5', '工具流程后']
    ])
  })

  it('registers prompt assembly and request projection without adding setup messages', () => {
    const release = vi.fn()
    const agentCtx = { on: vi.fn(() => release) }
    const agent = { ctx: agentCtx, id: 'synthetic-session', session: { header: {} } }
    const dispose = installConversationContext(agent, agent.ctx.eleckoiInputContinuations, 'unused-root', { capture: vi.fn() })
    expect(agentCtx.on).toHaveBeenCalledWith('system-prompt/assemble', expect.any(Function))
    expect(agent.projectModelRequest).toEqual(expect.any(Function))
    dispose()
    expect(agent.projectModelRequest).toBeUndefined()
    expect(release).toHaveBeenCalledOnce()
  })

  it('follows the hidden tool entry’s saved custom anchor and order', () => {
    const hidden = { ...setting('hidden', '先选发言角色。', 'insert_point_5', 1), kind: 'hidden_tool_timeline',
      promptPositionId: HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID }
    const later = { ...setting('later', '同位置的后一条。', 'insert_point_4', 1), promptPositionId: 'later' }
    const plan = requestProjectionPlan(context([later, hidden], [
      { id: 'later', name: '后一个位置', anchor: 'insert_point_4', side: 'after_setting_position', order: 2 },
      { id: HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID, name: '隐藏工具调用过程', anchor: 'insert_point_4', side: 'after_setting_position', order: 1 }
    ]))
    const projected = projectRequestMessages([
      message('user', '本轮输入', { kind: 'user' }),
      message('user', '工具结果', { kind: 'tool', callId: 'call-1' })
    ], plan)
    expect(projected.map(text)).toEqual(['本轮输入', '先选发言角色。', '同位置的后一条。', '工具结果'])
    expect(requestContextItems(projected, plan)[1]).toMatchObject({
      anchor: 'insert_point_4', source: '隐藏工具调用过程', title: '预设固定条目 · hidden'
    })
    expect(requestProjectionPlan(context([{ ...hidden, enabled: false }]))).toEqual([])
  })

  it('keeps durable DSH history when product context only supplies an opening prefix', () => {
    const native = [
      createUserMessage({ content: [{ type: 'text', text: '上一问' }], source: { kind: 'user' } }),
      message('assistant', '上一答', { kind: 'model', provider: 'test', model: 'test' }),
      createUserMessage({ content: [{ type: 'text', text: '当前问题' }], source: { kind: 'user' } })
    ]

    const projected = prependOpeningHistory(native, {
      history: [{ role: 'assistant', content: '开场白' }]
    })

    expect(projected.map((item) => [item.role, text(item)])).toEqual([
      ['assistant', '开场白'],
      ['user', '上一问'],
      ['assistant', '上一答'],
      ['user', '当前问题']
    ])
  })

  it('reuses native historical messages on every request and projects the current input', async () => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-product-history-request-'))
    const sessionId = 'session-product-history-request'
    const requestContextFile = join(root, 'request-context.jsonl')

    const contexts = runtimeContextsFor(sessionId, { conversationContext: {
        currentPromptText: '当前问题（已处理）',
        history: [{ role: 'assistant', content: '开场白' }]
    } })
    writeFileSync(join(root, `${sessionId}.json`), JSON.stringify({ model: { systemPrompt: '' }, }))
    const nativeMessages = [
      message('user', '上一问', { kind: 'user' }),
      {
        id: 'previous-reasoning', role: 'assistant', content: [{ type: 'reasoning', text: '上一轮思考' }],
        source: { kind: 'model', provider: 'test', model: 'test', replayState: { signature: 'synthetic-replay' } }
      },
      {
        id: 'previous-tool-call',
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{}' }],
        source: { kind: 'model', provider: 'test', model: 'test' }
      },
      {
        id: 'previous-tool-result',
        role: 'user',
        content: [{ type: 'tool-result', toolCallId: 'call-1', content: [{ type: 'text', text: '旧工具结果' }] }],
        source: { kind: 'tool', callId: 'call-1' }
      },
      message('assistant', '<FINAL>上一答</FINAL>', { kind: 'model', provider: 'test', model: 'test' }),
      message('user', '当前问题', { kind: 'user' })
    ]

    const recordedEvents = []
    const session = {
      id: sessionId,
      surface: { nodes: [] },
      eventAt: vi.fn(seq => recordedEvents.find(event => event.seq === seq)),
      append: vi.fn((type, data, options) => {
        const event = { seq: 10 + recordedEvents.length, type, data, ...options }
        recordedEvents.push(event)

        if (type === 'user/message') { session.surface.nodes.push(event.seq); nativeMessages.push(data) }
        return event
      }),
      deriveMessages: () => nativeMessages,
      snapshotEvents: () => [{ seq: 9, type: 'step/start', time: 2_345, data: { turn: 2, step: 1 } }]
    }
    const agentCtx = {
      eleckoiInputContinuations: { stateOf: () => ({ inputs: [{ turn: 2, messageId: nativeMessages.findLast(item => item.source.kind === 'user').id }] }) },
      on: vi.fn(() => vi.fn())
    }
    agentCtx.eleckoiRuntimeContexts = contexts
    const agent = { ctx: agentCtx, id: sessionId, session }
    const previews = { capture: vi.fn() }
    const dispose = installConversationContext(agent, agent.ctx.eleckoiInputContinuations, root, previews)
    const options = {
      provider: 'test',
      model: 'test',
      sessionId,
      messages: nativeMessages
    }

    const result = await agent.projectModelRequest(options, { turn: 2, step: 1 })
    expect(previews.capture).not.toHaveBeenCalled()
    result.onDispatch({ ...options, messages: result.messages })

    expect(text(result.messages[0])).toBe('开场白')
    nativeMessages.slice(0, -1).forEach((message, index) => expect(result.messages[index + 1]).toBe(message))
    expect(text(result.messages.at(-1))).toBe('当前问题（已处理）')
    expect(session.append).not.toHaveBeenCalled()
    expect(previews.capture).toHaveBeenCalledWith(session, expect.objectContaining({ messages: result.messages }), [],
      { round: 1, turn: 2, step: 1, inputMessageId: nativeMessages.findLast(item => item.source.kind === 'user').id })
    expect(text(nativeMessages.findLast(message => message.source.kind === 'user'))).toBe('当前问题')
    expect(recordedEvents.some(event => event.type === 'eleckoi/request-context')).toBe(false)
    expect(recordedEvents).toEqual([])
    expect(existsSync(requestContextFile)).toBe(false)

    nativeMessages.push(
      {
        id: 'current-reasoning', role: 'assistant',
        content: [{ type: 'reasoning', text: '当前轮次推理' }],
        source: { kind: 'model', provider: 'test', model: 'test' }
      },
      {
        id: 'current-tool-call', role: 'assistant',
        content: [{ type: 'tool-call', id: 'call-2', name: 'lookup', arguments: '{}' }],
        source: { kind: 'model', provider: 'test', model: 'test' }
      },
      {
        id: 'current-tool-result', role: 'user',
        content: [{ type: 'tool-result', toolCallId: 'call-2', content: [{ type: 'text', text: '本轮工具结果' }] }],
        source: { kind: 'tool', callId: 'call-2' }
      }
    )
    const continuation = await agent.projectModelRequest(options, { turn: 2, step: 2 })
    expect(continuation.messages.slice(0, -3)).toEqual(result.messages)
    nativeMessages.slice(-3).forEach((message, index) => expect(continuation.messages.at(index - 3)).toBe(message))
    expect(continuation.messages.find(message => message.id === 'previous-reasoning').source.replayState)
      .toEqual({ signature: 'synthetic-replay' })

    dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('changes only the provider-facing latest user text and retains its image blocks', () => {
    const image = { type: 'image', mediaType: 'image/png', data: 'aW1hZ2U=' }
    const previous = message('user', '上一轮', { kind: 'user' })
    const current = createUserMessage({
      content: [{ type: 'text', text: '原文' }, image],
      source: { kind: 'user' }
    })
    const projected = projectCurrentUserPrompt([previous, current], { currentPromptText: '模型提示词' })

    expect(projected[0]).toBe(previous)
    expect(text(projected[1])).toBe('模型提示词')
    expect(projected[1].content[1]).toEqual(image)
    expect(text(current)).toBe('原文')
  })

  it('keeps the native checkpoint and surviving messages in their original order', () => {
    const checkpoint = createUserMessage({
      content: [{ type: 'text', text: '<compacted-summary>较早历史摘要</compacted-summary>' }],
      source: { kind: 'compact-checkpoint' }
    })
    const native = [
      checkpoint,
      message('assistant', '<FINAL>上一答</FINAL>', { kind: 'model', provider: 'test', model: 'test' }),
      message('user', '最新输入', { kind: 'user' })
    ]
    const projected = prependOpeningHistory(native, { history: [{ role: 'assistant', content: '开场白' }] })
    expect(text(projected[0])).toBe('开场白')
    native.forEach((message, index) => expect(projected[index + 1]).toBe(message))
  })

  it('keeps cache and every custom position in the diagnostic projection view', () => {
    const rendered = renderRuntimeContext(context([
      setting('point-1', '第一插入点', 'insert_point_1', 1),
      { ...setting('cache', '缓存内容', null, 2), triggerMode: 'agent_tool', agentReadStrategy: 'required' },
      { ...setting('dynamic-required', '动态必读 <%= getvar("score") %>', null, 3),
        triggerMode: 'agent_tool', agentReadStrategy: 'required', contentMode: 'ejs' },
      setting('point-2', '第二插入点', 'insert_point_2', 1),
      setting('point-3', '输入前', 'insert_point_3', 1)
    ]))
    expect(rendered).toBe('第一插入点\n\n[Setting #S01: cache]\n缓存内容\n\n第二插入点\n\n输入前')
  })

  it('projects the full mixed body into the chosen position while keeping the saved template', async () => {
    const body = '首段\n<% if (getvar("oil") === 0) { %>灯塔熄灭。\n<% } %>尾段'
    const source = context([{ ...setting('mixed', body, 'insert_point_3', 1), contentMode: 'ejs' }])
    const messages = [message('user', '当前输入', { kind: 'user' })]
    const lit = await requestWithTemplates(source, messages, [], { oil: 1 })
    const dark = await requestWithTemplates(source, messages, [], { oil: 0 })
    expect(lit.map(text)).toEqual(['首段\n尾段', '当前输入'])
    expect(dark.map(text)).toEqual(['首段\n灯塔熄灭。\n尾段', '当前输入'])
    expect(source.settingLibrary.entries[0].content).toBe(body)
  })

  it('only sends disabled EJS output through the entry that references it', async () => {
    const body = '<% if (lastUserMessage.includes("午夜")) { %>信号：<%- await getwi("关闭的素材") %><% } %>'
    const fragment = '午夜钟声。'.repeat(5000) + '最后一响。'
    const source = context([
      { ...setting('关闭的模板', body, 'insert_point_1', 1),
        enabled: false, triggerMode: 'agent_tool', agentReadStrategy: 'keyword', keywords: ['未命中的词'], contentMode: 'ejs' },
      { ...setting('关闭的素材', fragment, null, 2), enabled: false, contentMode: 'plain_text' },
      { ...setting('agent-preset:synthetic:paused', '<% throw new Error("未引用的模板不应执行") %>', 'insert_point_2', 3),
        enabled: false, contentMode: 'ejs' }
    ])
    const requestFor = async (libraryContext, input) => {
      const messages = [message('user', '上一问', { kind: 'user' }),
        message('assistant', '上一答', { kind: 'model' }), message('user', input, { kind: 'user' })]
      const rendered = await requestWithTemplates(libraryContext, messages, visibleDialogueHistory(messages), {})
      return rendered.map(text)
    }
    expect(await requestFor(source, '午夜到了')).toEqual(['上一问', '上一答', '午夜到了'])

    const caller = { ...setting('agent-preset:synthetic:caller', '<%- await getwi("关闭的模板") %>', 'insert_point_4', 1),
      contentMode: 'ejs' }
    const referenced = context([...source.settingLibrary.entries, caller])
    expect(await requestFor(referenced, '午夜到了')).toEqual(['上一问', '上一答', '午夜到了', `信号：${fragment}`])
    expect(await requestFor(referenced, '白天到了')).toEqual(['上一问', '上一答', '白天到了'])
    expect(source.settingLibrary.entries[0]).toMatchObject({ enabled: false, agentReadStrategy: 'keyword', content: body })
  })

  it('reports a failed template and still sends the other settings and current input', async () => {
    const broken = { ...setting('引用失效的设定', '<%- await getwi("缺失素材") %>', 'insert_point_1', 1), contentMode: 'ejs' }
    const source = context([
      broken,
      { ...setting('正常模板', '<%= "保留文字" %>', 'insert_point_3', 2), contentMode: 'ejs' }
    ])
    const warn = vi.fn()
    const messages = [message('user', '当前输入', { kind: 'user' })]
    const rendered = await requestWithTemplates(source, messages, [], {}, { logger: { warn } })
    expect(rendered.map(text)).toEqual(['保留文字', '当前输入'])
    expect(warn).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('getwi 找不到设定：缺失素材'))
    expect(source.settingLibrary.entries[0]).toEqual(broken)
  })

  it('uses custom position anchors and ignores disabled/on-demand entries', () => {
    const entries = settingInjections(context([
      { ...setting('custom', '自定义位置', 'insert_point_2', 2), promptPositionId: 'custom-position' },
      { ...setting('disabled', '不应出现', 'insert_point_2', 1), enabled: false },
      { ...setting('on-demand', '按需读取', 'insert_point_5', 1), triggerMode: 'agent_tool' }
    ], [{ id: 'custom-position', name: '输入前扩展', anchor: 'insert_point_3', side: 'before_setting_position', order: 7 }]))

    expect(entries).toEqual([expect.objectContaining({
      id: 'custom',
      anchor: 'insert_point_3',
      traceSource: '输入前扩展',
      content: '自定义位置',
      positionOrder: 7,
      order: 2
    })])
  })

  describe('visible dialogue history', () => {
    it('keeps visible user input and final replies without tool steps', () => {
      const messages = [
        message('system', '系统配置', { kind: 'plugin:system' }),
        message('user', '旧输入', { kind: 'user' }),
        { ...message('assistant', '', { kind: 'model' }), content: [{ type: 'tool-call', id: 'call-1', name: 'lookup', arguments: '{}' }] },
        message('user', '工具结果', { kind: 'tool', callId: 'call-1' }),
        message('assistant', '<FINAL>旧回复</FINAL>', { kind: 'model' })
      ]
      expect(visibleDialogueHistory(messages)).toEqual([
        { role: 'user', content: '旧输入' },
        { role: 'assistant', content: '旧回复' }
      ])
    })

    it('drops the trailing user input retained by regeneration', () => {
      const messages = [
        message('user', '旧输入', { kind: 'user' }),
        message('assistant', '旧回复', { kind: 'model' }),
        message('user', '当前输入', { kind: 'user' })
      ]
      expect(visibleDialogueHistory(messages, messages.at(-1).id)).toEqual([
        { role: 'user', content: '旧输入' },
        { role: 'assistant', content: '旧回复' }
      ])
      expect(visibleDialogueHistory(messages).at(-1)).toEqual({ role: 'user', content: '当前输入' })
      expect(() => visibleDialogueHistory(messages, 'missing-input')).toThrow('重新生成保留的用户输入不在当前 Session 中')
    })

    it('preserves every entry and long first, middle and last replies in a large history', () => {
      const count = 10_001
      const long = '合成长正文'.repeat(4_001)
      const selected = new Set([0, 5_000, count - 1])
      const messages = Array.from({ length: count }, (_, index) => [
        message('user', `合成输入-${index}`, { kind: 'user' }),
        message('assistant', `合成回复-${index}${selected.has(index) ? long : ''}`, { kind: 'model' })
      ]).flat()
      const history = visibleDialogueHistory(messages)
      expect(history).toHaveLength(count * 2)
      for (const index of selected) expect(history[index * 2 + 1].content).toBe(`合成回复-${index}${long}`)
      expect(history.at(-1).content.endsWith(long)).toBe(true)
    })

    it('keeps a trailing compaction checkpoint', () => {
      const messages = [
        message('user', '旧输入', { kind: 'user' }),
        message('assistant', '旧回复', { kind: 'model' }),
        message('user', '<compacted-summary>摘要</compacted-summary>', { kind: 'user' })
      ]
      expect(visibleDialogueHistory(messages).at(-1)).toEqual({
        role: 'user',
        content: '<compacted-summary>摘要</compacted-summary>'
      })
    })

    it('returns empty history when no messages are available', () => {
      expect(visibleDialogueHistory(undefined)).toEqual([])
      expect(visibleDialogueHistory([])).toEqual([])
    })
  })
})

function setting(id, content, position, order) {
  return {
    id,
    title: id,
    enabled: true,
    content,
    kind: 'normal',
    triggerMode: 'always',
    position,
    promptPositionId: '',
    insertRole: 'user',
    order
  }
}

function message(role, content, source) {
  return {
    id: `message-${role}-${content}`,
    role,
    content: [{ type: 'text', text: content }],
    source
  }
}
