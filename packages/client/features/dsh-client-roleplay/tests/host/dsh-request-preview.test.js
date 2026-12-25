import { officialTrajectoryFixture } from '../../../../../../tests/helpers/officialTrajectory.js'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import * as SpillPolicy from '@deepseek-ai/dsh-spill-policy'
import { runtimeContextsFor } from '../../../../../../tests/helpers/runtime-contexts.js'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId, SessionStore } from '@deepseek-ai/dsh-session'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { LlmAdapter, createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { AgentRegistry } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installConversationContext, projectRequestInput, requestContextItems } from '../../src/host/conversation-context.mjs'
import { RequestPreviewStore } from '../../src/host/request-preview.mjs'
import { ModelRequestTransforms } from '../../src/host/model-request-transforms.mjs'
import { SettingSelectionTransforms } from '../../src/host/setting-selection-transforms.mjs'
import { inputContinuationsProjection } from '../../src/host/input-continuations-projection.mjs'
import { apply as applySettingLibraryTools } from '../../src/host/setting-library-tools.mjs'
import ToolResultStore from '../../src/host/tool-result-store.mjs'
import { rewindDshSession } from '../../../../../host/runtime/src/sessionRewind'
import { editDshSessionMessage } from '../../../../../host/runtime/src/sessionMessageEdit'
import { readDshSessionLog } from '../../../../../host/runtime/src/trajectory'

const cleanups = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
const user = text => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
const store = () => { const value = new RequestPreviewStore(); cleanups.push(() => value.close()); return value }
const start = (session, turn, text) => {
  session.append('turn/start', { turn })
  session.append('user/message', user(text), { surfaceOp: 'append' })
  session.append('step/start', { turn, step: 1 })
}

describe('actual request previews retained only by the running Host', { timeout: 30_000 }, () => {
  it.each(['inline', 'invalid script', 'spilled', 'prepared only spilled'])('transforms complete messages and then renders setting EJS (%s)', async mode => {
    const breakPair = mode === 'invalid script'
    const preparedOnly = mode === 'prepared only spilled'
    const spill = mode === 'spilled' || preparedOnly
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-author-prompt-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const ctx = new Context()
    cleanups.push(() => ctx.fiber.dispose())
    const sessionId = SessionId('synthetic-selected-settings')
    const entry = (id, title, content, contentMode) => ({
      id, title, content, contentMode, kind: 'normal', triggerMode: 'agent_tool', enabled: true, agentReadStrategy: 'normal'
    })
    const suffix = spill ? '合成溢出正文。'.repeat(6500) + '最后一句。' : ''
    const template = '模板掷出 <%= Number("{{dice}}") || getvar("dice") %> 点。脚本标记 {{dice}}'
      + (spill && !preparedOnly ? `<%- ${JSON.stringify(suffix)} %>` : '')
    const early = '<%# eleckoi:prepare %>\n已准备 <%= getvar("dice") %> 点。脚本标记 {{dice}} <%- "<" + "%= 99 %" + ">" %>'
    const earlyResult = '已准备 4 点。脚本标记 {{dice}} <%= 99 %>'
    const entries = [
      entry('plain', '骰子设定', '你掷出 {{dice}} 点。', 'plain_text'),
      entry('ejs', '模板骰子', template, 'ejs'),
      entry('prepare-selected', '提前选读', preparedOnly ? `${early}<%- ${JSON.stringify(suffix)} %>` : early, 'ejs')
    ]
    const paths = preparedOnly ? ['提前选读'] : entries.map(item => item.title)
    const placed = { ...entry('placed', '直接骰点', '预先确定的点数 <%= Number("{{dice}}") || getvar("dice") %><%# eleckoi:prepare %>', 'ejs'),
      triggerMode: 'always', position: 'instructions' }
    const earlyPlaced = { ...entry('prepare-placed', '提前常驻', early, 'ejs'),
      triggerMode: 'always', position: 'insert_point_2' }
    const rejected = [
      { ...placed, id: 'reject-placed', content: '被筛掉的常驻设定' },
      { ...entry('reject-required', '被筛掉的必读', '秘密必读正文', 'plain_text'), agentReadStrategy: 'required' },
      { ...entry('reject-keyword', '被筛掉的关键词', '秘密关键词正文', 'plain_text'), agentReadStrategy: 'keyword', keywords: ['骰子'] },
      entry('reject-select', '被筛掉的选读', '秘密选读正文', 'plain_text')
    ]
    const library = { characterId: 'synthetic-character', groups: [], entries: [...entries, placed, earlyPlaced, ...rejected] }
    const contexts = runtimeContextsFor(sessionId, { variables: { enabled: true, state: { dice: 4 } },
      conversationContext: { settingLibrary: library }, settings: { enabled: true, history: [],
      library } })
    writeFileSync(join(root, `${sessionId}.json`), JSON.stringify({ model: {} }))
    ctx.provide('eleckoiRuntimeContexts', contexts)
    const selectors = new SettingSelectionTransforms(ctx)
    const select = vi.fn(candidates => candidates.filter(candidate => !candidate.id.startsWith('reject-')).map(candidate => candidate.id))
    selectors.register({ id: 'pick', transform: select })
    selectors.register({ id: 'invalid', order: 10, transform: () => ['outside-the-library'] })
    ctx.provide('eleckoiSettingSelectionTransforms', selectors)
    ctx.provide('eleckoiModelRequestTransforms', new ModelRequestTransforms(ctx))
    const observed = []
    const plugin = (id, order, transform) => ({
      name: id,
      inject: ['eleckoiModelRequestTransforms'],
      apply(scope) {
        scope.effect(() => scope.eleckoiModelRequestTransforms.register({ id, order, transform }))
      }
    })
    await ctx.plugin(plugin('verify-request', 30, (messages, request) => {
      const marker = messages.at(-1).content[0].text
      observed.push({ marker, turn: request.turn, step: request.step, sessionId: request.sessionId })
      return [...messages.slice(0, -1), createSystemMessage(`${marker} → second`)]
    }))
    await ctx.plugin(plugin('break-tool-pair', 20, messages => messages.filter(message => message.role !== 'tool')))
    await ctx.plugin(plugin('mark-request', 10, async messages => {
      await Promise.resolve()
      return [...messages, createSystemMessage('first')]
    }))
    const inputMessages = []
    ctx.provide('eleckoiAuthorScriptsApi', { hasPromptTransforms: () => true, async transformPrompt(_, json) {
      inputMessages.push(JSON.parse(json))
      const messages = JSON.parse(json)
      for (const message of messages) {
        for (const block of message.content) if (block.type === 'text') block.text = block.text.replaceAll('{{dice}}', '5')
      }
      messages.unshift({ role: 'system', content: [{ type: 'text', text: 'Script-added instruction.' }] })
      messages.push({ role: 'user', content: [{ type: 'text', text: 'Script-added input.' }] })
      if (breakPair && messages.some(message => message.role === 'tool')) {
        return JSON.stringify(messages.filter(message => !message.content.some(block => block.type === 'tool-call')))
      }
      return JSON.stringify(messages)
    } })
    for (const plugin of [LlmRuntime, SessionStore, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry]) await ctx.plugin(plugin)
    let saveSpill
    if (spill) {
      ctx.provide('sessionQuery', { readSession: vi.fn() })
      await ctx.plugin(ToolResultStore, { root: join(root, 'spill'), cleanupPeriodDays: 0 })
      await ctx.plugin(SpillPolicy, { maxInlineTokens: 700, pagedTools: ['eleckoi_read_setting_files'] })
      saveSpill = vi.spyOn(ctx.spillStore, 'saveText')
    }
    const inputContinuations = await ctx.sessionProjections.register(inputContinuationsProjection)
    await ctx.plugin(AgentLoop, { agents: [] })
    applySettingLibraryTools(ctx)
    const dispatched = []
    class Adapter extends LlmAdapter {
      async resolveModel(provider, id) { return { provider, id, name: id } }
      async *stream(options) {
        dispatched.push(options.messages)
        const block = dispatched.length === 1
          ? { type: 'tool-call', id: 'read-dice', name: 'eleckoi_read_setting_files', arguments: JSON.stringify({ paths }) }
          : { type: 'text', text: '骰子已读取。' }
        yield { type: 'block-start', index: 0, blockType: block.type }
        if (block.type === 'tool-call') yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        else yield { type: 'text-delta', index: 0, text: block.text }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['synthetic'], new Adapter())
    const handle = await ctx.agents.create({ sessionId, agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    const previews = store()
    installConversationContext(handle.agent, inputContinuations, root, previews, contexts)
    handle.agent.followup(user('查阅骰子设定。'))
    await handle.agent.whenIdle()

    const tool = messages => messages.find(message => message.role === 'tool')
    const files = message => JSON.parse(message.content[0].text).files.map(({ path, content }) => [path, content])
    expect(dispatched).toHaveLength(2)
    expect(observed).toEqual([
      { marker: 'first', turn: 1, step: 1, sessionId },
      { marker: 'first', turn: 1, step: 2, sessionId }
    ])
    expect(dispatched.map(messages => messages.at(-1).content[0].text)).toEqual(['first → second', 'first → second'])
    expect(dispatched[0][0]).toMatchObject({ role: 'system', content: [{ type: 'text', text: 'Script-added instruction.' }] })
    expect(dispatched[0].flatMap(message => message.content)).toContainEqual({ type: 'text', text: '预先确定的点数 5' })
    expect(inputMessages[0].flatMap(message => message.content)).toContainEqual({ type: 'text', text: placed.content })
    expect(inputMessages[0].flatMap(message => message.content)).toContainEqual({ type: 'text', text: earlyResult })
    expect(dispatched[0].flatMap(message => message.content)).toContainEqual({ type: 'text', text: earlyResult.replace('{{dice}}', '5') })
    expect(library.entries.find(item => item.id === 'prepare-placed').content).toBe(early)
    expect(tool(dispatched[0])).toBeUndefined()
    const original = paths.map(title => {
      const { id, content } = entries.find(item => item.title === title)
      return [title, id === 'prepare-selected' ? earlyResult + (preparedOnly ? suffix : '') : content]
    })
    expect(files(tool(inputMessages[1]))).toEqual(original)
    const saved = handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result').data.message
    expect(files(saved)).toEqual(original)
    expect(JSON.parse(saved.content[0].text).files.map(file => file.path)).toEqual(paths)
    expect(JSON.stringify(dispatched)).not.toContain('被筛掉的')
    expect(library.entries).toEqual(expect.arrayContaining(rejected))
    expect(select).toHaveBeenCalledTimes(1)
    if (spill) {
      expect(saveSpill).toHaveBeenCalledOnce()
      expect(tool(dispatched[1]).content[0].text).toContain('Full formatted result stored at:')
      const [{ content, owner, source }] = saveSpill.mock.calls[0]
      expect(owner.sessionId).toBe(sessionId)
      expect(source.callId).toBe(saved.toolCallId)
      const retainedFiles = JSON.parse(content).files
      expect(retainedFiles.find(file => file.path === '提前选读').content).toBe(earlyResult.replace('{{dice}}', '5') + (preparedOnly ? suffix : ''))
      if (!preparedOnly) expect(retainedFiles.find(file => file.path === '模板骰子').content).toBe(`模板掷出 5 点。脚本标记 5${suffix}`)
      expect(content).not.toContain('setting_template_id')
      const { locator } = await saveSpill.mock.results[0].value
      const loaded = await ctx.spillStore.readResult({ file_path: locator, limit: Buffer.byteLength(content) },
        { agent: handle.agent, signal: new AbortController().signal }, 'settings')
      expect(loaded).toMatchObject({ next_offset: null, content })
    } else if (breakPair) {
      expect(files(tool(dispatched[1]))).toEqual([['骰子设定', '你掷出 {{dice}} 点。'], ['模板骰子', '模板掷出 4 点。脚本标记 {{dice}}'], ['提前选读', earlyResult]])
      expect(JSON.stringify(dispatched[1])).not.toContain('Script-added')
    } else {
      expect(files(tool(dispatched[1]))).toEqual([['骰子设定', '你掷出 5 点。'], ['模板骰子', '模板掷出 5 点。脚本标记 5'], ['提前选读', earlyResult.replace('{{dice}}', '5')]])
    }
    expect(handle.agent.session.snapshotEvents().findLast(event => event.type === 'turn/end').data.reason.kind).toBe('completed')
    expect(tool(dispatched[1]).toolCallId).toBe(saved.toolCallId)
    expect(entries[1].content).toBe(template)
    expect(JSON.stringify(handle.agent.session.deriveMessages())).not.toContain('first → second')
    const records = previews.list(sessionId)
    expect(records.map(({ round, request }) => [round, request])).toEqual([[1, 1], [1, 2]])
    expect(records.map(({ id }) => previews.read(sessionId, id).items.at(-1).content)).toEqual(['first → second', 'first → second'])
  })

  it('cancels an in-flight Host transform and unregisters a disposed plugin', async () => {
    const ctx = new Context()
    cleanups.push(() => ctx.fiber.dispose())
    const transforms = new ModelRequestTransforms(ctx)
    const dispose = transforms.register({ id: 'waiting', transform: () => new Promise(() => {}) })
    const controller = new AbortController()
    const messages = [user('original')]
    const request = { signal: controller.signal }
    const pending = transforms.apply(messages, request)
    const reason = new Error('cancelled')
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    dispose()
    await expect(transforms.apply(messages, {})).resolves.toBe(messages)
  })

  it('captures actual official-loop dispatches, keeps edited and regenerated requests distinct, and restores no previews from disk', async () => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-live-preview-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const contexts = runtimeContextsFor('synthetic-loop')
    const sessionId = SessionId('synthetic-loop')
    const write = (instruction, prompt) => {
      contexts.get(sessionId).conversationContext = { historyMode: 'prefix', history: [{ role: 'assistant', content: '合成开场' }], currentPromptText: prompt,
        cast: [{ id: 'synthetic-cast', name: '合成发言角色' }],
        settingLibrary: { entries: [{ id: 'synthetic-standing', title: '合成常驻', enabled: true, triggerMode: 'always', position: 'instructions', content: '合成常驻 {{literal}}', order: 0 }] } }
      writeFileSync(join(root, `${sessionId}.json`), JSON.stringify({ model: { systemPrompt: instruction } }))
    }
    write('合成指令一', '合成处理后的输入一 {{dice}}')
    const ctx = new Context()
    cleanups.push(() => ctx.fiber.dispose())
    const transformPrompt = vi.fn(async (_, messagesJson) => {
      const messages = JSON.parse(messagesJson)
      for (const message of messages) for (const block of message.content) {
        if (block.type === 'text') block.text = block.text.replaceAll('{{dice}}', '4')
      }
      return JSON.stringify(messages)
    })
    ctx.provide('eleckoiAuthorScriptsApi', { hasPromptTransforms: () => true, transformPrompt })
    for (const plugin of [LlmRuntime, SessionStore, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry]) await ctx.plugin(plugin)
    const inputContinuations = await ctx.sessionProjections.register(inputContinuationsProjection)
    await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
    await ctx.plugin(AgentLoop, { agents: [] })
    const previews = store()
    const dispatched = []
    class Adapter extends LlmAdapter {
      async resolveModel(provider, id) { return { provider, id, name: id } }
      async *stream(options) {
        dispatched.push(options.messages)
        const text = '<FINAL>合成最终回复</FINAL>'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['synthetic'], new Adapter())
    const handle = await ctx.agents.create({ sessionId, agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    installConversationContext(handle.agent, inputContinuations, root, previews, contexts)
    handle.agent.followup(user('合成原始输入一'))
    await handle.agent.whenIdle()
    write('合成指令二', '合成处理后的输入二')
    handle.agent.followup(user('合成原始输入二'))
    await handle.agent.whenIdle()
    const catalog = previews.list(sessionId)
    expect(catalog.map(({ round, request }) => [round, request])).toEqual([[1, 1], [2, 1]])
    expect(JSON.parse(transformPrompt.mock.calls[0][1])).toContainEqual(expect.objectContaining({
      role: 'user', content: [{ type: 'text', text: '合成处理后的输入一 {{dice}}' }]
    }))
    expect(dispatched[0].flatMap(message => message.content).map(block => block.text)).toContain('合成处理后的输入一 4')
    for (const [index, request] of catalog.entries()) expect(previews.read(sessionId, request.id).items).toEqual(requestContextItems(dispatched[index]))
    const systemText = messages => messages.filter(message => message.role === 'system').flatMap(message => message.content).filter(block => block.type === 'text').map(block => block.text).join('\n\n')
    expect(systemText(dispatched[0])).toMatch(/^合成指令一\n\n/)
    expect(systemText(dispatched[1])).toMatch(/^合成指令二\n\n/)
    expect(systemText(dispatched[1]).match(/合成指令二/g)).toHaveLength(1)
    const events = handle.agent.session.snapshotEvents()
    const trajectory = officialTrajectoryFixture().replace(events)
    expect(trajectory.requests[0].prompt.system).toBe(systemText(dispatched[0]))
    expect(trajectory.requests.at(-1).prompt.system).toBe(systemText(dispatched[1]))
    expect(systemText(dispatched[0])).toContain('合成指令一\n\n合成常驻 {{literal}}')
    expect(systemText(dispatched[0])).toContain('eleckoi_roleplay_reply')
    expect(systemText(dispatched[0])).not.toMatch(/合成发言角色|推进剧情|环境描写/)
    const systemEvents = events.filter(event => event.type === 'system/message')
    expect(systemEvents.some(event => systemText([event.data.message]).startsWith('合成指令一\n\n'))).toBe(true)
    expect(systemEvents.some(event => systemText([event.data.message]).startsWith('合成指令二\n\n'))).toBe(true)
    expect(events.some(event => event.type.startsWith('eleckoi/request-'))).toBe(false)
    expect(events.some(event => event.type === 'user/message' && event.data.source.kind === 'plugin:eleckoi-request-projection')).toBe(false)
    expect(JSON.stringify(ctx.sessionProjections.snapshot(handle.agent.session))).not.toContain('合成指令二')
    await handle.dispose()

    const sessionRoot = join(root, 'sessions')
    const inputs = events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')
    expect(inputs[0].data.content[0].text).toBe('合成原始输入一')
    editDshSessionMessage(sessionRoot, sessionId, inputs[0].seq, 'user', '合成编辑后的历史输入')
    expect(previews.read(sessionId, catalog[1].id).items).toEqual(requestContextItems(dispatched[1]))
    rewindDshSession(sessionRoot, sessionId, 2, inputs[1].seq, true)
    write('合成重新生成指令', '合成重新生成输入')
    const regenerated = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    installConversationContext(regenerated.agent, inputContinuations, root, previews, contexts)
    regenerated.agent.continueFromInput(inputs[1].data.id)
    await regenerated.agent.whenIdle()
    await regenerated.dispose()
    expect(previews.list(sessionId).map(({ round, request }) => [round, request])).toEqual([[1, 1], [2, 1], [2, 2]])
    expect(previews.read(sessionId, previews.list(sessionId).at(-1).id).items).toEqual(requestContextItems(dispatched.at(-1)))
    expect(JSON.stringify(dispatched.at(-1))).toContain('合成编辑后的历史输入')
    expect(systemText(dispatched.at(-1))).toMatch(/^合成重新生成指令\n\n/)
    expect(systemText(dispatched.at(-1)).match(/合成常驻/g)).toHaveLength(1)
    const stored = readDshSessionLog(sessionRoot, sessionId)
    expect(stored.header.id).toBe(sessionId)
    expect(stored.events.filter(event => event.type === 'user/message' && event.data.id === inputs[1].data.id)).toHaveLength(1)
    expect(stored.events.some(event => event.type.startsWith('eleckoi/request-'))).toBe(false)
    const fresh = store()
    expect(fresh.list(stored.header.id)).toEqual([])
    expect(() => fresh.read(stored.header.id, catalog[0].id)).toThrow('当前运行期间')
    rewindDshSession(sessionRoot, sessionId, 2, inputs[1].seq)
    expect(readDshSessionLog(sessionRoot, sessionId).events.some(event => event.type === 'user/message' && event.data.id === inputs[1].data.id)).toBe(false)
  })

  it('captures 700 large requests without adding preview events or bodies to official projections and streams only the catalog', async () => {
    const ctx = new Context()
    cleanups.push(() => ctx.fiber.dispose())
    const registry = new SessionProjectionRegistry(ctx)
    const session = Session.create(SessionId('synthetic-growth'))
    const previews = store()
    const controller = new AbortController()
    const feed = previews.stream(session.id, controller.signal)
    expect((await feed.next()).value).toEqual([])
    const setting = '合成设定'.repeat(16384)
    const chat = '合成输入'.repeat(2048)
    const result = '合成工具结果'.repeat(1024)
    const snapshot = { historyMode: 'prefix', history: [], plan: [{ id: 'synthetic-setting', anchor: 'insert_point_3', role: 'user', content: setting,
      placementRank: 1, positionOrder: 0, order: 1, traceTitle: '合成设定', traceSource: '用户输入前' }] }
    const transform = { instructions: '合成指令'.repeat(16384), currentPromptText: null }
    for (let turn = 1; turn <= 100; turn++) {
      session.append('turn/start', { turn })
      session.append('user/message', user(chat), { surfaceOp: 'append' })
      for (let step = 1; step <= 7; step++) {
        session.append('step/start', { turn, step })
        const messages = projectRequestInput(session.deriveMessages(), snapshot, transform)
        const before = session.seq
        previews.capture(session, { provider: 'synthetic', model: 'synthetic', messages }, snapshot.plan, { round: turn, turn, step })
        expect(session.seq).toBe(before)
        const callId = `synthetic-${turn}-${step}`
        session.append('assistant/message', { turn, step, stream: [], message: {
          id: `reply-${callId}`, role: 'assistant', source: { kind: 'model', provider: 'synthetic', model: 'synthetic' },
          content: step < 7 ? [{ type: 'tool-call', id: callId, name: 'synthetic-tool', arguments: '{}' }]
            : [{ type: 'text', text: '<FINAL>合成最终回复</FINAL>' }]
        } }, { surfaceOp: 'append' })
        if (step < 7) session.append('tool/result', { turn, step, message: {
          id: `result-${callId}`, role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
          content: [{ type: 'text', text: result }]
        } }, { surfaceOp: 'append' })
        session.append('step/end', { turn, step })
      }
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
    }
    const catalog = previews.list(session.id)
    expect(catalog).toHaveLength(700)
    expect(catalog.at(-1)).toMatchObject({ round: 100, request: 7 })
    expect((await feed.next()).value).toEqual(catalog)
    for (const text of [setting, chat, result, transform.instructions]) expect(JSON.stringify(catalog)).not.toContain(text)
    const items = previews.read(session.id, catalog.at(-1).id).items
    expect(items.filter(item => item.kind === 'user')).toHaveLength(100)
    const tools = items.filter(item => item.kind === 'tool')
    expect(tools).toHaveLength(600)
    expect(tools[0].content).toContain(result)
    expect(tools.at(-1).content).toContain(result)
    const position = items.findIndex(item => item.anchor === 'insert_point_3')
    expect(items[position]).toMatchObject({ content: setting, title: '合成设定' })
    expect(items[position + 1]).toMatchObject({ title: '用户最新输入', content: chat })
    expect(session.snapshotEvents().filter(event => event.type.startsWith('eleckoi/request-'))).toEqual([])
    expect(JSON.stringify(registry.checkpoint(session))).not.toContain(setting)
    expect(JSON.stringify(registry.snapshot(session))).not.toContain(transform.instructions)
    controller.abort()
    expect((await feed.next()).done).toBe(true)
  })

  it('isolates conversations, releases deleted sessions and ends subscriptions on Host disposal', async () => {
    const previews = store()
    const first = Session.create(SessionId('synthetic-first'))
    const second = Session.create(SessionId('synthetic-second'))
    start(first, 1, '合成第一会话')
    start(second, 1, '合成第二会话')
    const historicalRead = vi.spyOn(first, 'snapshotEvents').mockImplementation(() => { throw new Error('不得同步读取历史事件') })
    const request = previews.capture(first, { provider: 'synthetic', model: 'synthetic', messages: first.deriveMessages() }, [], { round: 1, turn: 1, step: 1 })
    expect(historicalRead).not.toHaveBeenCalled()
    expect(() => previews.read(second.id, request.id)).toThrow('当前运行期间')
    const controller = new AbortController()
    const feed = previews.stream(first.id, controller.signal)
    expect((await feed.next()).value).toHaveLength(1)
    previews.forget(first.id)
    expect((await feed.next()).value).toEqual([])
    expect(() => previews.read(first.id, request.id)).toThrow('当前运行期间')
    const next = feed.next()
    previews.close()
    expect((await next).done).toBe(true)
    controller.abort()
  })
})
