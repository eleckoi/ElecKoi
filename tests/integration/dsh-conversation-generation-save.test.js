import SessionQuery from '@deepseek-ai/dsh-session-query'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { runtimeContextsFor } from '../helpers/runtime-contexts.js'
import { captureSerializedRequest } from '../helpers/captureModelRequest.js'
import { roleplayReplyArguments, streamRoleplayReply } from '../helpers/tool-call.js'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { detachedSession } from '../helpers/dshSessionData.js'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionProjectionCache from '@deepseek-ai/dsh-session-projection-cache'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import LocalCredentialProvider from '@deepseek-ai/dsh-credentials-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import productDataPlugin from '@eleckoi/dsh-product-data'
import { ElecKoiConversationLifecycle } from '../../packages/host/product-api/src/conversationLifecycle'
import { ConversationChangeFeed, CharacterConfigurationChangeFeed } from '../../packages/host/product-api/src/index'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteDatabase } from '../helpers/SqliteDatabase'
import { ConversationRepository } from '../../packages/host/product-data/src/domain/conversations/ConversationRepository'
import { VariableStateRepository } from '../../packages/host/product-data/src/domain/variables/VariableStateRepository'
import { VariableConfigRepository } from '../../packages/host/product-data/src/domain/variables/VariableConfigRepository'
import * as roleplayPlugin from '../../packages/client/features/dsh-client-roleplay/src/index.js'
import { DELEGATED_ROLEPLAY_REPLY_EVENT, roleplayReplyMessages } from '@eleckoi/dsh-product-api'
import { createRoleplayHistoryReader } from '../../packages/client/features/dsh-client-roleplay/src/host/roleplay-history.mjs'
import { readSessionSnapshot, writeSessionSnapshot } from '../../packages/client/features/dsh-client-roleplay/src/host/session-snapshot.mjs'
import { readDshSessionLog } from '../../packages/host/runtime/src/trajectory'
import { rewindDshSession } from '../../packages/host/runtime/src/sessionRewind'
import * as sessionEditPlugin from '../../packages/host/runtime/src/sessionEditPlugin'

const cleanups = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fixture({ stream, withoutSnapshot = false, character } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'eleckoi-generation-save-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'product.sqlite3')
  for (const [key, value] of Object.entries({ ELECKOI_DATABASE_PATH: path, ELECKOI_MEDIA_ROOT: root,
    ELECKOI_WORKSPACE_ROOT: root, ELECKOI_SESSION_SNAPSHOT_ROOT: root, ELECKOI_PRESET_ROOT: root,
    ELECKOI_PRESET_TEMPLATE_PATH: resolve('apps/desktop/resources/dsh/agent-preset-template/agent.cordis.yml'), ELECKOI_SESSION_BRIDGE_ROOT: root,
    DSH_SESSION_ROOT: join(root, 'sessions') })) {
    const previous = process.env[key]; process.env[key] = value
    cleanups.push(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const initial = new SqliteDatabase(path)
  initial.open()
  let conversationId = character ? undefined : new ConversationRepository(initial).create({ title: '合成聊天' }).conversation.id
  initial.close()
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  for (const plugin of [LlmRuntime, SessionStore, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry]) await ctx.plugin(plugin)
  await ctx.plugin(Storage)
  for (const [plugin, config] of [[StorageJson, { root: join(root, 'storage') }], [StorageDomain, { backend: 'json' }]]) {
    const { name, inject, apply, Config } = plugin
    await ctx.plugin({ name, inject, apply, Config }, config)
  }
  await ctx.plugin(SessionProjectionCache, { writeEveryEvents: 100, writeIntervalMs: 60000 })
  await ctx.plugin(LocalAttachmentStore, { dshHome: root })
  await ctx.plugin(LocalCredentialProvider, { dshHome: root, path: join(root, '.credentials.yaml'), watch: false })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(PersistedSessionData)
  await ctx.plugin(SessionQuery)
  await ctx.plugin(AgentLoop)
  await ctx.plugin(productDataPlugin)
  if (character) {
    ctx.eleckoiProductData.createCharacter(character)
    conversationId = ctx.eleckoiProductData.createConversation({
      title: '合成聊天', metadata: { characterId: character.id, characterName: character.name }
    }).conversation.id
  }
  await ctx.plugin(ElecKoiConversationLifecycle)
  const changes = []
  await ctx.plugin({ name: 'synthetic-roleplay-services',
    provide: ['sessionController', 'agentDefaultModel', 'agentPresets', 'settings', 'workspaceRegistry',
      'eleckoiConversationChanges', 'eleckoiCharacterConfigurationChanges'], apply(owner) {
    owner.provide('sessionController', {})
    owner.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'synthetic', model: 'synthetic' }) })
    owner.provide('agentPresets', { register: async () => async () => {} })
    owner.provide('settings', { describe: () => [] })
    owner.provide('workspaceRegistry', { list: () => [], unpinSession: async () => {}, unarchiveSession: async () => {} })
    const feed = new ConversationChangeFeed()
    const publish = feed.publish.bind(feed)
    feed.publish = change => { changes.push(change); publish(change) }
    owner.provide('eleckoiConversationChanges', feed)
    const configurationFeed = new CharacterConfigurationChangeFeed()
    owner.provide('eleckoiCharacterConfigurationChanges', configurationFeed)
    owner.on('dispose', () => { feed.close(); configurationFeed.close() })
  } })
  class Adapter extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id } }
    async *stream(options) {
      if (stream) { yield* stream(options); return }
      yield* streamRoleplayReply('合成正文', options)
    }
  }
  ctx.llm.registerAdapter(['synthetic'], new Adapter())
  const input = { operationId: 'synthetic-attempt', conversationId, runtimeSessionId: conversationId, turn: 1 }
  ctx.eleckoiConversationLifecycle.begin(input)


  mkdirSync(join(root, 'eleckoi-active'), { recursive: true })
  writeFileSync(join(root, 'eleckoi-active', 'preset.json'), JSON.stringify({ id: 'eleckoi-active', plugins: [] }))
  mkdirSync(join(root, conversationId), { recursive: true })
  if (!withoutSnapshot) writeSessionSnapshot(root, conversationId, { conversationId, operationId: input.operationId,
    variablesEnabled: true, mountedPresetId: 'eleckoi-active',
    model: { provider: 'synthetic', model: 'synthetic' } })
  const editor = ctx.plugin(sessionEditPlugin)
  await ctx.plugin(roleplayPlugin)
  if (!withoutSnapshot) ctx.eleckoiRuntimeContexts.set(conversationId, runtimeContextsFor(conversationId, { conversationId, variables: { enabled: true, state: { score: 1 } }, generationVariableStateJson: ctx.eleckoiProductData.snapshotConversationRuntime(conversationId).variableStateJson }).get(conversationId))
  await editor
  await vi.waitFor(() => {
    expect(ctx.get('eleckoiSessionEditor')).toBeDefined()
    expect(ctx.get('eleckoiAutoIllustration')).toBeUndefined()
    expect(ctx.get('eleckoiRoleplaySessions')).toBeDefined()
  })
  const handle = await ctx.agents.create({ sessionId: SessionId(conversationId), agentOptions: { provider: 'synthetic', model: 'synthetic' } })
  return { ctx, root, path, conversationId, input, handle, changes }
}

function run(f) {
  f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成输入' }], source: { kind: 'user' } }))
  return f.handle.agent.whenIdle()
}

describe('official Session and product save boundary', { timeout: 30_000 }, () => {
  it('installs the roleplay request projection after preparing a Session first activated without a local snapshot', async () => {
    const requests = [];
    const members = [{ id: 'speaker-a', name: '合成角色甲' }, { id: 'speaker-b', name: '合成角色乙' }]
    const character = { id: 'synthetic-character', name: '合成角色卡',
      cast: members.map(member => ({ ...member, portraitAssetId: null, circleAssetId: null, squareAssetId: null, crop: null })) }
    const blocks = [{ name: '合成角色甲', text: '合成第一段\n\n第二自然段' },
      { name: '合成角色乙', text: '合成另一角色' }]
    const newMember = { id: 'new-speaker', name: '新角色', portraitAssetId: null, circleAssetId: null, squareAssetId: null, crop: null }
    const nextBlocks = [{ name: newMember.name, text: '合成新增角色发言' }]
    const f = await fixture({ withoutSnapshot: true, character, async *stream(options) {
      requests.push(options);
      yield* streamRoleplayReply(requests.length === 1 ? blocks : nextBlocks);
    } });
    expect(existsSync(join(f.root, `${f.conversationId}.json`))).toBe(false);
    f.ctx.sessionController.resolveAgent = async () => ({ agent: f.handle.agent });
    await f.ctx.eleckoiRoleplaySessions.preparePrompt(f.conversationId, 'Synthetic prepared input');
    expect(f.ctx.eleckoiRuntimeContexts.has(f.conversationId)).toBe(true);
    await run(f);
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.ctx.eleckoiRoleplaySessions.currentOperation(f.conversationId));
    expect(requests).toHaveLength(1);
    const tool = requests[0].tools.find(tool => tool.name === 'eleckoi_roleplay_reply')
    expect(Object.keys(tool.parameters.properties)).toEqual(['speaker_1', 'content_1', 'speaker_2', 'content_2'])
    expect(tool.description).toContain('Eligible speakers for this turn: ["合成角色甲","合成角色乙"].')
    expect(tool.description).toContain('The reply body can be in any format.')
    expect(tool.description).toContain('Do not prepend a redundant "Character Name:" prefix or speaker labels from the chat history.')
    const systemText = request => request.messages.filter(message => message.role === 'system')
      .flatMap(message => message.content.map(block => block.text)).join('\n')
    expect(systemText(requests[0])).not.toMatch(/合成角色甲|合成角色乙/)
    expect(f.ctx.eleckoiRequestPreviews.list(f.conversationId)).toHaveLength(1);
    const { events } = readDshSessionLog(join(f.root, 'sessions'), f.conversationId)
    expect(roleplayReplyMessages(events)).toMatchObject([{ blocks:
      blocks.map(({ name, text }, index) => ({ kind: 'speech', text, speakerName: name, speakerId: members[index].id })) }])
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } });
    await f.ctx.eleckoiPresetRegistrar.selectForSession(f.conversationId);
    expect(f.ctx.eleckoiRequestPreviews.list(f.conversationId)).toHaveLength(1);
    f.ctx.eleckoiProductData.updateCharacter({ id: character.id, cast: [...character.cast, newMember] });
    const observeSession = vi.spyOn(f.ctx.sessionQuery, 'observeSession');
    await f.ctx.eleckoiRoleplaySessions.preparePrompt(f.conversationId, 'Synthetic next input');
    await run(f);
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.ctx.eleckoiRoleplaySessions.currentOperation(f.conversationId));
    expect(observeSession.mock.calls.filter(([id]) => id === f.conversationId)).toHaveLength(0);
    observeSession.mockRestore();
    expect(f.ctx.eleckoiProductData.captureRuntimeHistory(f.conversationId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ turn: 2, phase: 'before' }),
      expect.objectContaining({ turn: 2, phase: 'after' }),
    ]));
    expect(requests).toHaveLength(2);
    const firstReply = events.find(event => event.type === 'assistant/message').data.message
    const firstResult = events.find(event => event.type === 'tool/result').data.message
    expect(requests[1].messages.find(message => message.id === firstReply.id)).toEqual(firstReply)
    expect(requests[1].messages.find(message => message.id === firstResult.id)).toEqual(firstResult)
    expect(firstReply.content).toContainEqual(expect.objectContaining({
      type: 'tool-call', name: 'eleckoi_roleplay_reply',
      arguments: JSON.stringify(roleplayReplyArguments(blocks))
    }))
    const nextTool = requests[1].tools.find(tool => tool.name === 'eleckoi_roleplay_reply');
    expect(Object.keys(nextTool.parameters.properties)).toEqual(['speaker_1', 'content_1', 'speaker_2', 'content_2', 'speaker_3', 'content_3']);
    expect(nextTool.description).toContain('Eligible speakers for this turn: ["合成角色甲","合成角色乙","新角色"].')
    expect(systemText(requests[1])).not.toMatch(/合成角色甲|合成角色乙|新角色/);
    expect(roleplayReplyMessages(readDshSessionLog(join(f.root, 'sessions'), f.conversationId).events).at(-1)?.blocks)
      .toMatchObject([{ kind: 'speech', text: nextBlocks[0].text, speakerName: newMember.name, speakerId: newMember.id }]);
  });

  it('reads a long Session once, inserts a late delegation in order, and rebuilds for a rewritten Session', async () => {
    const ctx = new Context()
    cleanups.push(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionData)
    await ctx.plugin(SessionQuery)
    const id = SessionId('synthetic-long-roleplay-history')
    const enter = () => {
      const session = detachedSession(ctx, id)
      const detach = ctx.sessions.enter(session)
      ctx.sessions.announce(session)
      cleanups.push(detach)
      return { session, detach }
    }
    const appendReply = (session, index, text, anchorSeq = session.seq) => {
      session.append(DELEGATED_ROLEPLAY_REPLY_EVENT, { id: `reply-${index}`, status: 'complete',
        anchorSeq, anchorMessageId: `input-${index}`, speakerName: '合成角色', text }, { ignorable: true })
    }
    const first = enter()
    for (let index = 0; index < 250; index += 1) appendReply(first.session, index, `合成对白 ${index}`)
    const readHistory = createRoleplayHistoryReader(ctx)
    const observe = vi.spyOn(ctx.sessionQuery, 'observeSession')
    const before = await readHistory(id)
    expect(before).toHaveLength(250)
    expect(await readHistory(id)).toBe(before)
    appendReply(first.session, 250, '晚到的子代理对白', 10)
    const after = await readHistory(id)
    expect(after).toHaveLength(251)
    expect(after[0]).toBe(before[0])
    expect(after[249]).toBe(before[248])
    expect(after[11].content).toBe('合成角色：晚到的子代理对白')
    expect(before).toHaveLength(250)
    expect(observe).toHaveBeenCalledOnce()

    first.detach()
    const rewritten = enter()
    appendReply(rewritten.session, 0, '改过的对白')
    expect(await readHistory(id)).toMatchObject([{ content: '合成角色：改过的对白' }])
    expect(observe).toHaveBeenCalledTimes(2)
  });

  it('dispatches the current standing instructions without duplicating older system prompts', async () => {
    const requests = []
    const f = await fixture({ async *stream(options) { requests.push(options); yield* streamRoleplayReply('合成正文', options) } })
    const saved = readSessionSnapshot(f.root, f.conversationId)
    writeSessionSnapshot(f.root, f.conversationId, { ...saved, model: { ...saved.model, systemPrompt: 'Synthetic old instructions' } })
    run(f)
    await f.handle.agent.whenIdle()
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId)
    f.ctx.sessionController.resolveAgent = async () => ({ agent: f.handle.agent })
    const product = f.ctx.eleckoiProductData
    const prepare = product.prepareConversationRuntime.bind(product)
    vi.spyOn(product, 'prepareConversationRuntime').mockImplementation((...args) => {
      const runtime = prepare(...args)
      runtime.conversationContext = { ...runtime.conversationContext, settingLibrary: { entries: [{ id: 'synthetic-standing', enabled: true,
        triggerMode: 'always', position: 'instructions', content: 'Synthetic current {{literal}} instructions' }] } }
      return runtime
    })
    const original = f.handle.agent.session.deriveMessages().find(message => message.role === 'assistant')
    await f.ctx.eleckoiRoleplaySessions.preparePrompt(f.conversationId, 'Synthetic second input')
    await run(f)
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.ctx.eleckoiRoleplaySessions.currentOperation(f.conversationId))
    expect(requests).toHaveLength(2)
    const messages = requests[1].messages
    const system = messages.find(message => message.role === 'system').content.map(block => block.text).join('')
    expect(system.split('\n\n')).toEqual([
      'Synthetic current {{literal}} instructions',
      expect.stringContaining('Start each turn by checking <roleplay_output_protocol>'),
      'You are an AI agent powered by DeepSeek Harness.'
    ])
    expect(JSON.stringify(messages)).not.toContain('Synthetic old instructions')
    expect(messages.find(message => message.id === original.id)).toBe(original)
  })

  it.each([
    { field: 'content_1', pattern: '/原文前半。\\s*原文后半。/g', replaced: '原文前半。' },
    { field: 'content_2', pattern: '/开错路/g', replaced: '开错路' },
  ])('rewrites only the matching speaker field $field in the actual request', async ({ field, pattern, replaced }) => {
    const names = ['合成发言甲', '合成发言乙']
    const storyboard = '[分镜:开错路]'
    const figure = '<figure style="margin:8px 0 10px"><img src="asset://00000000-0000-4000-8000-000000000001" alt="合成分镜"></figure>'
    const character = { id: 'synthetic-regex-character', name: '合成角色卡',
      cast: names.map((name, index) => ({ id: `speaker-${index}`, name, portraitAssetId: null,
        circleAssetId: null, squareAssetId: null, crop: null })) }
    const blocks = [{ name: names[0], text: '原文前半。' }, { name: names[0], text: '原文后半。' },
      { name: names[1], text: storyboard }]
    const requests = []
    const f = await fixture({ withoutSnapshot: true, character, async *stream(options) {
      requests.push(options.messages)
      yield* streamRoleplayReply(blocks)
    } })
    const library = f.ctx.eleckoiProductData.readRegexLibrary('character', character.id)
    const rewritten = '供模型续写的正文。'
    const rule = { id: 'synthetic-reply-prompt', name: '合成回复提示词', pattern,
      replacement: `<!-- eleckoi:regex-ejs:start --><%= ${JSON.stringify(rewritten)} %><!-- eleckoi:regex-ejs:end -->`,
      targets: ['AiOutput'], enabled: true, order: 0,
      displayOnly: false, promptOnly: true, runOnEdit: false, minDepth: 1, maxDepth: 1 }
    const displayRule = { ...rule, id: 'synthetic-reply-display', name: '合成回复显示', replacement: '界面中的正文。',
      pattern: '/原文前半。\\s*原文后半。/g', displayOnly: true, promptOnly: false, minDepth: 0, maxDepth: 0 }
    const imageRule = { ...displayRule, id: 'synthetic-storyboard', name: '合成分镜 · 开错路',
      pattern: '/\\[分镜:开错路\\]/g', replacement: figure, order: 1 }
    const inputRule = { ...rule, id: 'synthetic-user-input', name: '合成用户输入', targets: ['UserInput'],
      pattern: '^第二次输入$', replacement: '发送给模型的用户输入', minDepth: 0, maxDepth: 0 }
    const rules = [rule, displayRule, imageRule, inputRule]
    f.ctx.eleckoiProductData.saveRegexLibrary({ ...library, rules }, rules.map(({ id }) => id))
    f.ctx.sessionController.resolveAgent = async () => ({ agent: f.handle.agent })
    const send = async text => {
      await f.ctx.eleckoiRoleplaySessions.preparePrompt(f.conversationId, text)
      f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await f.handle.agent.whenIdle()
      await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.ctx.eleckoiRoleplaySessions.currentOperation(f.conversationId))
    }
    await send('第一次输入')
    const originalReply = roleplayReplyMessages(readDshSessionLog(join(f.root, 'sessions'), f.conversationId).events)[0]
    const message = {
      id: String(originalReply.addressSeq), role: 'assistant', roleplayReply: true, content: originalReply.content,
      status: 'complete', variableStateJson: '{}', createdAt: new Date(originalReply.event.time).toISOString(),
      roleplayBlocks: originalReply.blocks
    }
    expect(f.ctx.eleckoiProductData.projectConversationMessages(f.conversationId, [{ ...message, status: 'streaming' }]))
      .toMatchObject([{ displayContent: message.content }])
    expect(f.ctx.eleckoiProductData.projectConversationMessages(f.conversationId, [message])).toMatchObject([{ roleplayGroups: [
      { sourceText: '原文前半。\n\n原文后半。', displayText: displayRule.replacement },
      { sourceText: storyboard, displayText: expect.stringContaining(figure) }
    ] }])
    const rawReply = messages => messages.find(message => message.id === originalReply.messageId)
    const latestInput = messages => messages.findLast(message => message.source.kind === 'user').content
    const native = f.handle.agent.session.deriveMessages()
    const expectedArgs = roleplayReplyArguments(blocks)
    expectedArgs[field] = field === 'content_1' ? rewritten : `[分镜:${rewritten}]`
    const originalMessage = rawReply(native)
    const originalCall = originalMessage.content.find(block => block.type === 'tool-call')
    const receipt = native.find(message => message.role === 'tool' && message.toolCallId === originalCall.id)
    function expectRewrittenReply(messages) {
      const projected = rawReply(messages)
      const call = projected.content.find(block => block.type === 'tool-call')
      expect(projected.source).toEqual(originalMessage.source)
      expect(call).toMatchObject({ id: originalCall.id, name: originalCall.name })
      expect(JSON.parse(call.arguments)).toEqual(expectedArgs)
      expect(messages.find(message => message.id === receipt.id)).toBe(receipt)
      expect(messages.some(message => message.source.kind === 'plugin:eleckoi-roleplay-prompt')).toBe(false)
      expect(JSON.stringify(messages)).not.toContain(replaced)
    }
    await send('第二次输入')
    expect(requests).toHaveLength(2)
    expectRewrittenReply(requests[1])
    expect(latestInput(requests[1])).toEqual([{ type: 'text', text: inputRule.replacement }])
    const wire = await captureSerializedRequest('deepseek_messages', { messages: requests[1], tools: [] })
    const wireBlocks = wire.messages.flatMap(message => message.content)
    expect(wireBlocks.find(block => block.type === 'tool_use' && block.id === originalCall.id)?.input).toEqual(expectedArgs)
    expect(wireBlocks.some(block => block.type === 'tool_result' && block.tool_use_id === originalCall.id)).toBe(true)
    expect(JSON.stringify(wire.messages)).not.toContain(replaced)
    const { events } = readDshSessionLog(join(f.root, 'sessions'), f.conversationId)
    expect(events.findLast(event => event.type === 'user/message' && event.data.source.kind === 'user').data.content)
      .toEqual([{ type: 'text', text: '第二次输入' }])
    expect(roleplayReplyMessages(events)[0]).toMatchObject({ content: '合成发言甲：原文前半。\n\n原文后半。\n\n合成发言乙：' + storyboard,
      blocks: [{ speakerName: '合成发言甲', text: '原文前半。\n\n原文后半。' }, { speakerName: '合成发言乙', text: storyboard }] })
    expect(JSON.stringify(events)).not.toContain('asset://')
    expect(JSON.stringify(events)).not.toContain(rule.replacement)
    expect(JSON.stringify(events)).not.toContain(rewritten)
  })

  it.each([
    ['send', 'text'], ['send', 'reasoning'], ['regeneration', 'text'], ['regeneration', 'reasoning'],
  ])('settles an interrupted %s with only %s and reuses the official surface on the next input', async (mode, interruptedType) => {
    const started = Promise.withResolvers()
    const requests = []
    const f = await fixture({ async *stream(options) {
      requests.push(options)
      if (requests.length > 1) {
        yield* streamRoleplayReply('合成后续正文', options)
        return
      }
      const type = interruptedType
      const text = type === 'reasoning' ? '合成中断思考' : '合成中断正文'
      yield { type: 'block-start', index: 0, blockType: type }
      yield { type: `${type}-delta`, index: 0, text }
      if (requests.length === 1) {
        started.resolve()
        await new Promise((_resolve, reject) => {
          if (options.signal.aborted) reject(options.signal.reason)
          else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        })
      }
      yield { type: 'block-end', index: 0, block: { type, text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } })
    const original = createUserMessage({ content: [{ type: 'text', text: '合成原输入' }], source: { kind: 'user' } })
    if (mode === 'send') f.handle.agent.followup(original)
    else {
      f.handle.agent.session.append('user/message', original, { surfaceOp: 'append' })
      expect(f.handle.agent.continueFromInput(original.id)).toBe(1)
    }
    await started.promise
    f.handle.agent.cancel({ kind: 'user' }, { keepInbox: true })
    await f.handle.agent.whenIdle()
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId)
    const interruptedEvents = readDshSessionLog(join(f.root, 'sessions'), f.conversationId).events
    expect(interruptedEvents.find(event => event.type === 'assistant/message'))
      .toMatchObject({ surfaceOp: 'append', data: { interrupted: true,
        message: { content: [{ type: interruptedType }] } } })
    expect(interruptedEvents.at(-1))
      .toMatchObject({ type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted' } } })
    expect(f.ctx.eleckoiProductData.snapshotConversationRuntime(f.conversationId).variableStateJson).toBe('{}')

    const next = { ...f.input, operationId: 'synthetic-next-attempt', turn: 2 }
    f.ctx.eleckoiConversationLifecycle.begin(next)
    writeSessionSnapshot(f.root, f.conversationId, { ...readSessionSnapshot(f.root, f.conversationId), operationId: next.operationId })
    const followup = createUserMessage({ content: [{ type: 'text', text: '合成后续输入' }], source: { kind: 'user' } })
    f.handle.agent.followup(followup)
    await f.handle.agent.whenIdle()
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, next.operationId)
    const events = readDshSessionLog(join(f.root, 'sessions'), f.conversationId).events
    expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')
      .map(event => event.data.id)).toEqual([original.id, followup.id])
    expect(requests).toHaveLength(2)
    const interrupted = interruptedEvents.find(event => event.type === 'assistant/message').data.message
    expect(requests[1].messages.find(message => message.id === interrupted.id)).toEqual(interrupted)
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    expect(f.changes.filter(change => change.kind === 'generation')).toEqual([
      { kind: 'generation', conversationId: f.conversationId, error: '' },
      { kind: 'generation', conversationId: f.conversationId, error: '' },
    ])
  })

  it('finishes regeneration of a normally sent and interrupted input on the same durable Session', async () => {
    const started = Promise.withResolvers()
    let attempts = 0
    const f = await fixture({ async *stream(options) {
      if (++attempts > 1) {
        yield* streamRoleplayReply('合成重新生成正文', options)
        return
      }
      const text = '合成中断正文'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      if (attempts === 1) {
        started.resolve()
        await new Promise((_resolve, reject) => {
          if (options.signal.aborted) reject(options.signal.reason)
          else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        })
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } })
    const input = createUserMessage({ content: [{ type: 'text', text: '合成原输入' }], source: { kind: 'user' } })
    f.handle.agent.followup(input)
    await started.promise
    f.handle.agent.cancel({ kind: 'user' }, { keepInbox: true })
    await f.handle.agent.whenIdle()
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId)
    await f.handle.dispose()
    const sessionRoot = join(f.root, 'sessions')
    const original = readDshSessionLog(sessionRoot, f.conversationId).events.find(event => event.type === 'user/message' && event.data.id === input.id)
    rewindDshSession(sessionRoot, f.conversationId, 1, original.seq, true)
    const handle = await f.ctx.agents.resume({ resumeSessionId: SessionId(f.conversationId),
      agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    f.ctx.sessionController.resolveAgent = async () => ({ agent: handle.agent })
    await f.ctx.eleckoiRoleplaySessions.preparePrompt(f.conversationId, '合成原输入', undefined, input.id)
    const operationId = f.ctx.eleckoiRoleplaySessions.currentOperation(f.conversationId)
    expect(handle.agent.continueFromInput(input.id)).toBe(2)
    await handle.agent.whenIdle()
    await f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, operationId)
    await handle.dispose()
    const persisted = readDshSessionLog(sessionRoot, f.conversationId)
    expect(persisted.header.id).toBe(f.conversationId)
    expect(persisted.events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user')).toEqual([original])
    expect(persisted.events.at(-1)).toMatchObject({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    expect(f.changes.filter(change => change.kind === 'generation').map(change => change.error)).toEqual(['', ''])
  })

  it('waits for official Session persistence before committing variables and retains them after reopening', async () => {
    const f = await fixture()
    f.ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/end') f.ctx.eleckoiRuntimeContexts.forget(session.id)
    })
    let release
    const gate = new Promise(resolve => { release = resolve })
    let entered
    const started = new Promise(resolve => { entered = resolve })
    f.ctx.on('session/flush', async () => {
      entered()
      await gate
    })
    await run(f)
    let finished = false
    const pending = f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId).then(() => { finished = true })
    await Promise.race([started, pending.then(() => { throw new Error('Product save finished before Session persistence') })])
    expect(finished).toBe(false)
    expect(f.ctx.eleckoiProductData.snapshotConversationRuntime(f.conversationId).variableStateJson).toBe('{}')
    release(); await pending
    expect(readDshSessionLog(join(f.root, 'sessions'), f.conversationId).events.some(event => event.type === 'turn/end')).toBe(true)
    expect(f.changes).toContainEqual({ kind: 'generation', conversationId: f.conversationId, error: '' })
    expect(JSON.parse(f.ctx.eleckoiProductData.snapshotConversationRuntime(f.conversationId).variableStateJson)).toEqual({ score: 1 })
    await f.ctx.fiber.dispose()
    const reopened = new SqliteDatabase(f.path)
    reopened.open()
    try {
      expect(JSON.parse(new VariableStateRepository(reopened, new VariableConfigRepository(reopened)).viewerStates(f.conversationId).currentStateJson)).toEqual({ score: 1 })
      expect(reopened.native.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_generation_results'").get()).toBeUndefined()
    }
    finally { reopened.close() }
  })

  it('does not commit variables if the official durability barrier fails', async () => {
    const f = await fixture()
    f.ctx.on('session/flush', () => { throw new Error('synthetic disk failure') })
    await run(f)
    await expect(f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId)).rejects.toThrow('synthetic disk failure')
    expect(f.ctx.eleckoiProductData.snapshotConversationRuntime(f.conversationId).variableStateJson).toBe('{}')
  })

  it('preserves a manual variable update made while the AI was working', async () => {
    const f = await fixture()
    f.ctx.eleckoiProductData.replaceConversationVariableState(f.conversationId, '{"score":7}')
    await run(f)
    await expect(f.ctx.eleckoiConversationLifecycle.wait(f.conversationId, f.input.operationId)).rejects.toThrow('未覆盖当前变量')
    expect(JSON.parse(f.ctx.eleckoiProductData.snapshotConversationRuntime(f.conversationId).variableStateJson)).toEqual({ score: 7 })
  })
})
