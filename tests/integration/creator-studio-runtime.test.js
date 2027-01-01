import { executeToolCall } from '../helpers/tool-call.js'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as spillPolicy from '@deepseek-ai/dsh-spill-policy'
import ToolResultStore from '../../packages/client/features/dsh-client-roleplay/src/host/tool-result-store.mjs'
import { RESULT_READERS } from '../../packages/client/features/dsh-client-roleplay/src/host/tool-result-access.mjs'
import { Context } from '@deepseek-ai/cordis'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import * as SpawnSubagent from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as ForkSubagent from '@deepseek-ai/dsh-subagent-fork-in-process'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionQuery from '@deepseek-ai/dsh-session-query'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Commands from '@deepseek-ai/dsh-commands'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import * as compactCommand from '@deepseek-ai/dsh-command-compact'
import productDataPlugin from '@eleckoi/dsh-product-data'
import { CharacterConfigurationChangeFeed, ProductRecordChangeFeed } from '../../packages/host/product-api/src/index'
import * as studioAgent from '../../packages/client/features/dsh-client-creator-studio/src/host/agent.mjs'
import { creatorStudioProjection, CREATOR_STUDIO_EVENT } from '../../packages/client/features/dsh-client-creator-studio/src/host/projection.mjs'
import { installCreatorStudioRuntime } from '../../packages/client/features/dsh-client-creator-studio/src/host/runtime.mjs'
import { readDshSessionLog, rewindDshSession } from '@eleckoi/dsh-runtime'
import { captureSerializedRequest } from '../helpers/captureModelRequest.js'
import { officialChatFixture } from '../helpers/officialTrajectory.js'
import { emptyEntry } from '../../packages/host/product-data/src/domain/settingLibraries/index'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const cleanups = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function fixture(stream, creatorTools = true, { compaction = false, subagents = false, spill = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'eleckoi-studio-'))
  cleanups.push(() => { const child = relative(tmpdir(), root); if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('Unexpected cleanup path'); rmSync(root, { recursive: true, force: true }) })
  for (const [key, value] of Object.entries({ ELECKOI_DATABASE_PATH: join(root, 'product.sqlite'), ELECKOI_MEDIA_ROOT: join(root, 'media') })) {
    const previous = process.env[key]; process.env[key] = value
    cleanups.push(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  mkdirSync(join(root, 'media'))
  const ctx = new Context()
  const modelParameters = { synthetic: {} }
  ctx.provide('settings', { describe: () => [{ ns: 'eleckoi-client-models', value: { entries: {
    synthetic: { parameters: modelParameters }
  } } }] })
  cleanups.push(() => ctx.fiber.dispose())
  for (const plugin of [LlmRuntime, SessionStore, PersistedSessionData, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry, Commands, TokenMeter]) await ctx.plugin(plugin)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
  await ctx.plugin(SessionQuery)
  if (spill) {
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(WorkingDirectory, { defaultDirectory: root })
    await ctx.plugin(ToolResultStore, { root: join(root, 'tool-results'), cleanupPeriodDays: 0 })
    await ctx.plugin(spillPolicy, { maxInlineTokens: 12_500, pagedTools: Object.values(RESULT_READERS) })
  }
  await ctx.plugin(AgentLoop, { agents: [] })
  if (subagents) {
    ctx.provide('workingDirectory', {
      get: session => session.header.cwd ?? root,
      ensure: async agent => agent.session.header.cwd ?? root,
      set: async (_agent, directory) => directory,
    })
    await ctx.plugin(SubagentRuntime)
    await ctx.plugin(SpawnSubagent)
    await ctx.plugin(ForkSubagent)
  }
  await ctx.plugin(productDataPlugin)
  await ctx.plugin({ name: 'synthetic-studio-notifications', provide: ['eleckoiCharacterConfigurationChanges', 'eleckoiProductRecordChanges'], apply(owner) {
    const configuration = new CharacterConfigurationChangeFeed(), records = new ProductRecordChangeFeed()
    owner.provide('eleckoiCharacterConfigurationChanges', configuration); owner.provide('eleckoiProductRecordChanges', records)
    owner.on('dispose', () => { configuration.close(); records.close() })
  } })
  const projection = await ctx.sessionProjections.register(creatorStudioProjection)
  await ctx.plugin(Loader)
  ctx.loader.builtins.group = Group
  ctx.loader.builtins['synthetic-studio-agent'] = studioAgent
  ctx.loader.builtins['synthetic-compaction'] = BasicCompactionEngine
  ctx.loader.builtins['synthetic-compact-command'] = compactCommand
  await ctx.plugin(AgentPresetRegistry, { default: 'synthetic-studio-preset' })
  await ctx.agentPresets.register({ id: 'cordis', name: 'Synthetic baseline', plugins: [] })
  const requests = []
  const modelInfo = { synthetic: { reasoning: { efforts: [{ id: 'high', name: '合成高档位' }] }, defaultMaxTokens: 1024, context: { contextWindow: 1_000_000 } } }
  class Adapter extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, ...modelInfo[id] } }
    async *stream(options) { requests.push(options); yield* stream(options, requests.length) }
  }
  ctx.llm.registerAdapter(['synthetic'], new Adapter())
  const character = ctx.eleckoiProductData.createCharacter({ id: 'synthetic-character', name: '合成编辑目标', group: '', persona: { assistant_name: '合成角色', assistant_avatar: '', assistant_cover: '' } }).items[0]
  const config = { presetId: 'agent-preset-creator', creatorTools }
  const agentOptions = { provider: 'synthetic', model: 'synthetic' }
  await ctx.agentPresets.register({ id: 'synthetic-studio-preset', plugins: [
    ...(compaction ? [{ id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true }, config: [
      { id: 'basic', name: 'cordis:synthetic-compaction', config: { thresholdRatio: 0.007, quoteTokens: 0, maxTokens: 8192 } },
      { id: 'command', name: 'cordis:synthetic-compact-command' },
    ] }] : []),
    { id: 'creator', name: 'cordis:synthetic-studio-agent', config },
  ] })
  const setup = async owner => {
    await ctx.agentPresets.mount(owner, 'synthetic-studio-preset')
    owner.on('agent/prepare-step', ({ agent }) => { const selected = agent.model.current() ?? agentOptions; agent.model.select({ ...selected, reasoningEffort: modelParameters[selected.model]?.reasoningEffort }) })
  }
  let handle = await ctx.agents.create({ sessionId: SessionId('synthetic-studio-session'), meta: { agentPreset: 'synthetic-studio-preset' }, agentOptions, setup })
  handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: config.presetId, characterId: character.id }, { ignorable: true })
  cleanups.push(() => handle.dispose())
  return { ctx, projection, root, modelParameters, modelInfo, get handle() { return handle }, character, requests,
    async close() { await handle.dispose() },
    async reopen() {
      await handle.dispose()
      handle = await ctx.agents.resume({ resumeSessionId: SessionId('synthetic-studio-session'), agentOptions, setup })
    } }
}
async function* text(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

describe('AI creator studio official Agent integration', { timeout: 30_000 }, () => {
  it('returns usable operation schemas on the first group lookup and keeps explicit summaries available', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const describe = async args => {
      const result = await executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-discovery-contract', name: 'eleckoi_describe_toolset',
        arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
      expect(result.isError, JSON.stringify(result)).toBe(false)
      return JSON.parse(result.content[0].text)
    }
    const preset = await describe({ toolset_id: 'presetPrompts' })
    expect(preset.operations.map(item => item.id)).toEqual(['presetPrompts.glob', 'presetPrompts.grep', 'presetPrompts.read'])
    expect(preset.operations.every(item => item.inputSchema.type === 'object')).toBe(true)
    expect(preset.operations.find(item => item.id === 'presetPrompts.read').inputSchema.required).toContain('paths')
    expect(preset.operations.find(item => item.id === 'presetPrompts.glob').call_example).toEqual({ capability_id: 'presetPrompts.glob', arguments: {} })
    expect(preset.call_contract.result_read.exclusive_fields).toEqual(['result'])
    const roleplay = await describe({ toolset_id: 'roleplayPresets' })
    expect(roleplay.operations.find(item => item.id === 'roleplayPresets.edit_entry').inputSchema.required)
      .toEqual(expect.arrayContaining(['presetId', 'expectedRevision', 'id', 'old_string', 'new_string']))
    const creation = await describe({ toolset_id: 'character', operation_ids: ['character.create'] })
    expect(creation.operations).toHaveLength(1)
    expect(creation.operations[0].inputSchema.required).toContain('name')
    expect(creation.operations[0]).not.toHaveProperty('call_example')
    const character = await describe({ toolset_id: 'character' })
    expect(character.toolset.guide.join('\n')).toMatch(/单人卡.*多人卡/)
    expect(character.operations.map(item => item.id)).toEqual(expect.arrayContaining([
      'character.create_cast_member', 'character.update_cast_member', 'character.remove_cast_member', 'character.save_openings',
    ]))
    const opening = character.operations.find(item => item.id === 'character.save_openings').inputSchema.properties.openingMessages.items
    const scene = opening.anyOf.find(item => item.required.includes('segments'))
    expect(scene.required).not.toContain('content')
    expect(scene.properties.segments.description).toContain('speakerId')
    expect((await describe({ toolset_id: 'character', include_schema: false })).operations.every(item => !('inputSchema' in item))).toBe(true)
    expect((await describe({ toolset_id: 'presetPrompts', include_schema: true })).operations.every(item => item.inputSchema)).toBe(true)
  })

  it('edits only the selected roleplay preset through Studio tools and reopens the saved version', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const data = f.ctx.eleckoiProductData
    const studioPreset = data.readAgentPreset('agent-preset-creator')
    const roleplay = data.createAgentPreset('Synthetic roleplay', '', 'roleplay')
    const sibling = data.createAgentPreset('Synthetic sibling', '', 'roleplay')
    const groups = [{ id: 'synthetic-folder', name: 'Synthetic folder', parentId: '', order: 1, treeViewOrder: 1, createdAt: '', updatedAt: '' }]
    const oldEntries = Array.from({ length: 1001 }, (_, index) => ({
      ...emptyEntry(`synthetic-prompt-${index}`), title: `Prompt ${index}`, content: `Original ${index}`, groupId: groups[0].id,
      order: index + 1, treeViewOrder: index + 2, enabled: false,
    }))
    const selected = [oldEntries[0], oldEntries[500], oldEntries.at(-1)]
    for (const entry of selected) entry.content += `\n${'合成长提示词𠮷'.repeat(2048)}\n保留末行`
    const previousVersion = data.saveAgentPreset({ ...roleplay, groups, entries: [...roleplay.entries, ...oldEntries] }, [])
    const savedVersionId = `${roleplay.id}:v2`
    const current = data.saveAgentPreset({ ...previousVersion, activeVersionId: savedVersionId, activeVersionNumber: 2 }, [])
    data.setActiveAgentPreset(sibling.id)
    const publish = vi.spyOn(f.ctx.eleckoiCharacterConfigurationChanges, 'publish')
    const records = vi.spyOn(f.ctx.eleckoiProductRecordChanges, 'publish')
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: studioPreset.id, characterId: '' }, { ignorable: true })
    let sequence = 0
    const execute = (capability_id, args, envelope = {}) => executeToolCall(f.handle.agent.ctx.tools, {
      callId: `synthetic-roleplay-presets-${++sequence}`, name: 'eleckoi_call_capability', agent: f.handle.agent,
      arguments: { capability_id, ...(args === undefined ? {} : { arguments: args }), ...envelope },
      signal: new AbortController().signal,
    })
    const call = async (name, args) => {
      const result = await execute(`roleplayPresets.${name}`, args)
      expect(result.isError, JSON.stringify(result)).toBe(false)
      return JSON.parse(result.content[0].text).value
    }
    const denied = async (name, args, envelope) => {
      const result = await execute(`roleplayPresets.${name}`, args, envelope)
      expect(result.isError).toBe(true)
      expect(JSON.parse(result.content.at(-1).text).operation.id).toBe(`roleplayPresets.${name}`)
      return result.content[0].text
    }

    const catalog = await call('list')
    expect(catalog.activePresetId).toBe(sibling.id)
    expect(catalog.presets.map(item => item.id)).toEqual(expect.arrayContaining([roleplay.id, sibling.id]))
    expect(catalog.presets.map(item => item.id)).not.toContain(studioPreset.id)
    const presetId = roleplay.id
    const details = await call('read', { presetId })
    expect(details.entries).toHaveLength(current.entries.length)
    expect(details.entries.at(-1)).not.toHaveProperty('content')
    const ids = selected.map(entry => entry.id).reverse()
    const originals = await call('read_entries', { presetId, ids })
    expect(originals.entries.map(entry => entry.content)).toEqual(selected.map(entry => entry.content).reverse())
    expect(originals.revision).toBe(details.revision)
    const baseline = { presetId, expectedRevision: originals.revision }

    await denied('update', { ...baseline, presetId: studioPreset.id, changes: { name: 'Blocked' } })
    await denied('read', { presetId }, { character_id: f.character.id })
    const hidden = details.entries.find(entry => entry.kind === 'hidden_tool_timeline')
    expect(hidden.editable).toBe(false)
    await denied('update_entries', { ...baseline, updates: [{ id: hidden.id, changes: { content: 'Blocked' } }] })
    await denied('update_entries', { ...baseline, updates: [
      { id: ids[0], changes: { content: 'Blocked batch' } }, { id: 'wrong-prompt', changes: { enabled: true } },
    ] })
    expect(data.readAgentPreset(presetId)).toEqual(current)
    expect(publish).not.toHaveBeenCalled()

    const edited = await call('edit_entry', { ...baseline, id: ids[0], old_string: '保留末行', new_string: '已编辑末行' })
    expect(edited.updatedIds).toEqual([ids[0]])
    expect(publish).toHaveBeenCalledExactlyOnceWith({ kind: 'agentPresetDetails', presetId, catalogChanged: false })
    const content = originals.entries[0].content.replace('保留末行', '已编辑末行')
    expect(await denied('update', { ...baseline, changes: { name: 'Stale' } })).toContain('重新读取')
    const noChange = await call('update_entries', { presetId, expectedRevision: edited.revision, updates: [{ id: ids[0], changes: { content } }] })
    expect(noChange).toMatchObject({ revision: edited.revision, updatedIds: [] })
    expect(publish).toHaveBeenCalledTimes(1)

    const updated = await call('update_entries', { presetId, expectedRevision: edited.revision, updates: [
      { id: ids[0], changes: { enabled: true, triggerMode: 'always', position: 'instructions' } },
      { id: ids[1], changes: { title: 'Updated title' } },
    ] })
    const renamed = await call('update', { presetId, expectedRevision: updated.revision, changes: { name: 'Updated roleplay', usageInstructions: 'Updated notes' } })
    const created = await call('create_entry', { presetId, expectedRevision: renamed.revision,
      entry: { title: 'Added prompt', content: '<%= 42 %>', contentMode: 'ejs', groupId: groups[0].id } })
    const draft = await call('read_entries', { presetId, ids: [created.createdId] })
    expect(draft.entries[0]).toMatchObject({ content: '<%= 42 %>', contentMode: 'ejs', enabled: false, groupId: groups[0].id })
    const removed = await call('remove_entry', { presetId, expectedRevision: created.revision, id: created.createdId })
    expect(removed.removedId).toBe(created.createdId)
    expect(publish.mock.calls.map(([change]) => change.catalogChanged)).toEqual([false, false, true, true, true])
    expect(records).not.toHaveBeenCalled()
    expect(data.readAgentPresetCatalog().activePresetIds.roleplay).toBe(sibling.id)

    data.setActiveAgentPreset(presetId)
    const chat = data.createConversation({ metadata: { characterId: f.character.id } })
    data.close()
    await f.reopen()
    const reopened = await call('read_entries', { presetId, ids })
    expect(reopened.revision).toBe(removed.revision)
    expect(reopened.entries[0]).toMatchObject({ content, enabled: true, position: 'instructions' })
    expect(reopened.entries[1]).toMatchObject({ title: 'Updated title', content: selected[1].content })
    expect(reopened.entries[2]).toEqual(originals.entries[2])
    const payload = JSON.parse(Buffer.from(data.exportAgentPreset(presetId, 'json').base64, 'base64')).preset
    expect(payload.versions[0].entries.find(entry => entry.id === ids[0]).content).toBe(originals.entries[0].content)
    expect(payload.versions[1].entries.find(entry => entry.id === ids[0]).content).toBe(content)
    expect(data.prepareConversationRuntime(chat.conversation.id, 'Synthetic input').conversationContext.settingLibrary.entries)
      .toContainEqual(expect.objectContaining({ title: selected[2].title, content, enabled: true }))
    expect(data.readAgentPreset(studioPreset.id)).toEqual(studioPreset)
    expect(data.readAgentPreset(sibling.id)).toEqual(sibling)
  })

  it('creates, edits and removes card cast through the Studio tools and saves ordered openings', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const execute = (capability_id, args, character_id) => executeToolCall(f.handle.agent.ctx.tools, {
      callId: `synthetic-cast-${capability_id}`, name: 'eleckoi_call_capability', agent: f.handle.agent,
      arguments: { capability_id, ...(args === undefined ? {} : { arguments: args }), ...(character_id ? { character_id } : {}) },
      signal: new AbortController().signal,
    })
    const call = async (...args) => {
      const result = await execute(...args)
      expect(result.isError, JSON.stringify(result)).toBe(false)
      return JSON.parse(result.content[0].text).value
    }
    const card = await call('character.create', { name: '飞船上的两位' })
    const [primary] = card.cast
    await call('character.update_cast_member', { id: primary.id, changes: { name: '领航员' } })
    const assets = await call('assets.list')
    const imported = await call('assets.import', { expectedRevision: assets.revision, name: 'portrait.png', encoding: 'base64',
      content: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==' })
    const [portraitAssetId] = imported.importedIds
    const pilot = await call('character.create_cast_member', { name: '飞行员', portraitAssetId })
    const crop = { zoom: 1.2, offset: { x: 1, y: 2 }, rotation: 0 }
    await call('character.update_cast_member', { id: pilot.id, changes: { circleAssetId: portraitAssetId } })
    expect(await call('character.update_cast_member', { id: pilot.id, changes: { crop } })).toMatchObject({ portraitAssetId, circleAssetId: null, crop })
    const updated = await call('character.update', { authorName: '合成作者', coverAssetId: portraitAssetId, authorAvatarAssetId: portraitAssetId, profileLike: '合成简介' })
    expect(updated).toMatchObject({ authorName: '合成作者', profileLike: '合成简介' })
    expect(updated.authorAvatar).toBeTruthy()
    expect(updated.persona.assistant_cover).toBeTruthy()
    expect(updated.cast.map(({ name }) => name)).toEqual(['领航员', '飞行员'])

    const { characterId: _owner, ...openings } = await call('character.read_openings')
    const { content: _body, ...opening } = openings.openingMessages[0]
    const segments = [
      { id: 'cover', kind: 'cover', text: '灯亮了。' },
      { id: 'pilot', kind: 'speech', speakerId: pilot.id, text: '飞行员推上舱门。\n\n「出发吧。」' },
      { id: 'primary', kind: 'speech', speakerId: primary.id, text: '「航线已设定。」' },
    ]
    const alternate = { id: 'alternate', title: '备用', content: '改天出发。' }
    const saved = await call('character.save_openings', { ...openings, openingMessages: [{ ...opening, segments }, alternate] })
    expect(saved.openingMessages).toEqual([{ ...opening, segments, content: segments.map(item => item.text).join('\n\n') }, alternate])
    await call('character.update_cast_member', { id: pilot.id, changes: { name: '机长' } })
    const data = f.ctx.eleckoiProductData
    const chat = data.createConversation({ metadata: { characterId: card.id } })
    const scene = chat.messages[0].openingOptions[0].segments
    expect(scene.map(item => item.speakerName)).toEqual(['飞船上的两位', '机长', '领航员'])
    expect(scene[1]).toMatchObject({ speakerId: pilot.id, speakerAvatar: expect.stringContaining(portraitAssetId), speakerCrop: crop })
    const runtime = () => data.prepareConversationRuntime(chat.conversation.id, '准备出发').conversationContext
    expect(runtime().cast.map(({ name }) => name)).toEqual(['领航员', '机长'])
    expect(runtime().history[0].content).toContain('机长：飞行员推上舱门。')

    const other = data.createCharacter({ id: 'synthetic-other-cast-card', name: '另一张卡片' }).items.find(item => item.id === 'synthetic-other-cast-card')
    expect((await execute('character.create_cast_member', { name: '不能借用其他卡的图片', portraitAssetId }, other.id)).isError).toBe(true)
    const otherPilot = await call('character.create_cast_member', { name: '另一张卡片的角色' }, other.id)
    expect((await execute('character.remove_cast_member', { id: otherPilot.id })).isError).toBe(true)
    const invalid = await execute('character.save_openings', { ...openings,
      openingMessages: [{ ...opening, segments: [{ ...segments[1], speakerId: otherPilot.id }] }] })
    expect(invalid.isError).toBe(true)
    expect(invalid.content[0].text).toContain('不在本卡登场名单')
    expect(await call('character.read_openings')).toEqual(saved)

    expect(await call('character.remove_cast_member', { id: pilot.id })).toEqual({ removedId: pilot.id, name: '机长' })
    expect((await execute('character.remove_cast_member', { id: primary.id })).isError).toBe(true)
    expect((await call('character.read')).cast.map(item => item.id)).toEqual([primary.id])
    expect(runtime().cast.map(({ name }) => name)).toEqual(['领航员'])
    expect((await call('assets.list')).items.some(item => item.id === portraitAssetId)).toBe(true)
    expect(await call('character.read_openings')).toEqual(saved)
    expect(data.readConversationDetails(chat.conversation.id).messages[0].openingOptions[0].segments).toEqual(scene)
    const copied = await call('character.save_openings', { ...openings,
      openingMessages: [{ ...opening, segments }, alternate, { ...opening, id: 'copied-opening', title: '副本', segments }] })
    expect(copied.openingMessages.filter(item => item.segments).map(item => item.segments)).toEqual([segments, segments])
  })

  it('allows omitted empty read arguments while rejecting required read fields, nulls and omitted write arguments', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const execute = args => executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-empty-read-contract', name: 'eleckoi_call_capability',
      arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: '' }, { ignorable: true })
    const before = f.ctx.eleckoiProductData.readCharacters()
    const listed = await execute({ capability_id: 'character.list' })
    expect(listed.isError, JSON.stringify(listed)).toBe(false)
    expect(JSON.parse(listed.content[0].text).value.items.map(item => item.id)).toContain(f.character.id)
    expect(JSON.parse((await execute({ capability_id: 'character.read', character_id: f.character.id })).content[0].text).value.id).toBe(f.character.id)
    expect(f.projection.stateOf(f.handle.agent.session).characterId).toBe('')
    const preset = await execute({ capability_id: 'presetPrompts.glob' })
    expect(preset.isError, JSON.stringify(preset)).toBe(false)
    const mixed = await execute({ capability_id: 'character.create', arguments: { name: '不得创建' },
      result: { file_path: 'undefined', limit: 0, offset: 0, query: '' } })
    expect(mixed.isError).toBe(true)
    const { recovery } = JSON.parse(mixed.content.at(-1).text)
    expect(recovery).toMatchObject({ reason: 'mixed_call_forms', operation_executed: false })
    expect(recovery).not.toHaveProperty('ordinary_arguments')
    expect(f.ctx.eleckoiProductData.readCharacters()).toEqual(before)
    for (const args of [{ capability_id: 'presetPrompts.read' }, { capability_id: 'character.list', arguments: null },
      { capability_id: 'character.list', arguments: [] }, { capability_id: 'character.create' }, { capability_id: 'character.create', arguments: {} }]) {
      const result = await execute(args)
      expect(result.isError, JSON.stringify(args)).toBe(true)
      expect(result.content[0].text).toMatch(/^Error:/)
      const help = JSON.parse(result.content.at(-1).text)
      expect(help.operation.id).toBe(args.capability_id)
      expect(help.operation.inputSchema.type).toBe('object')
      if (args.capability_id === 'presetPrompts.read') expect(help.operation.inputSchema.required).toContain('paths')
      if (args.capability_id === 'character.create' && args.arguments === undefined) expect(help.recovery.operation_executed).toBe(false)
      else expect(help.recovery).not.toHaveProperty('operation_executed')
    }
    expect(f.ctx.eleckoiProductData.readCharacters()).toEqual(before)
  })

  it('recovers from mixed continuation arguments through the real Agent loop and completes a new character without altering the old one', async () => {
    const createdName = '合成工具恢复角色', body = '合成工具恢复设定𠮷\n末尾保留'
    let newId
    const f = await fixture(async function* (request, step) {
      const previous = step > 1 ? request.messages.findLast(message => message.role === 'tool') : undefined
      const previousValue = step > 1 && step !== 2 ? JSON.parse(previous.content[0].text) : undefined
      let name = 'eleckoi_call_capability', args
      if (step === 1) args = { capability_id: 'presetPrompts.glob', character_id: 'current-preset', result: { file_path: 'synthetic-not-a-result' } }
      else if (step === 2) {
        expect(previous.content[0].text).toContain('续读工具结果时只传 result')
        const help = JSON.parse(previous.content.at(-1).text)
        expect(help.recovery).toMatchObject({ reason: 'mixed_call_forms', operation_executed: false })
        expect(help.operation.inputSchema.type).toBe('object')
        args = help.operation.call_example
        expect(args).toEqual({ capability_id: 'presetPrompts.glob', arguments: {} })
      } else if (step === 3) {
        expect(Array.isArray(previousValue.value.files)).toBe(true)
        expect(previousValue.value).not.toHaveProperty('required_entries')
        name = 'eleckoi_describe_toolset'; args = { toolset_id: 'character' }
      } else if (step === 4) {
        const operation = previousValue.operations.find(item => item.id === 'character.create')
        expect(operation.inputSchema.required).toContain('name')
        args = { capability_id: operation.id, arguments: { name: createdName } }
      } else if (step === 5) {
        newId = previousValue.value.id
        expect(previousValue.value.name).toBe(createdName)
        args = { capability_id: 'settings.create', arguments: { title: '合成恢复设定', content: body } }
      } else if (step === 6) args = { capability_id: 'character.read' }
      else {
        expect(previousValue.value.id).toBe(newId)
        yield* text('Synthetic recovered creation completed'); return
      }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synthetic-contract-recovery-${step}`, name, arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    })
    const data = f.ctx.eleckoiProductData, initial = data.readSettingLibrary(f.character.id)
    const original = data.saveSettingLibrary(f.character.id, { ...initial, entries: [...initial.entries,
      { ...emptyEntry('synthetic-preserved-setting'), title: '合成原角色设定', content: '原角色长正文𠮷\n'.repeat(1001) + '原角色末尾保留' },
    ] })
    const before = data.readCharacters()
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: '' }, { ignorable: true })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: `新建角色“${createdName}”并保存配套设定。` }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(7)
    expect(JSON.stringify(f.requests[0].messages)).toContain('无需先绑定')
    expect(JSON.stringify(f.requests[0].messages)).not.toContain('修改已有角色时请用户从菜单选择角色')
    const events = f.handle.agent.session.snapshotEvents(), results = events.filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(6)
    expect(results.filter(event => event.data.message.isError)).toHaveLength(1)
    expect(events.filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    expect(data.readCharacters().items).toHaveLength(before.items.length + 1)
    expect(data.readCharacters().items.find(item => item.id === f.character.id)).toEqual(before.items.find(item => item.id === f.character.id))
    expect(data.readSettingLibrary(f.character.id)).toEqual(original)
    expect(data.readSettingLibrary(newId).entries.some(item => item.content === body)).toBe(true)
    for (const api of ['deepseek_messages', 'openai-completions', 'openai-responses']) {
      const request = await captureSerializedRequest(api, f.requests[1])
      if (api === 'openai-responses') {
        const tool = request.tools.find(t => t.name === 'eleckoi_call_capability')
        expect(tool.strict).toBe(false)
        expect(tool.parameters.required ?? []).toEqual([])
      }
      const wire = JSON.stringify(request)
      expect(wire).toContain('mixed_call_forms')
      expect(wire).toContain('call_example')
      expect(wire).toContain('presetPrompts.glob')
    }
    await f.reopen()
    expect(f.projection.stateOf(f.handle.agent.session).characterId).toBe(newId)
    expect(data.readSettingLibrary(newId).entries.some(item => item.content === body)).toBe(true)
  })

  it('imports real workspace media in byte windows and imports an independent HTML draft without exposing source paths as references', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') }, true, { spill: true })
    const data = f.ctx.eleckoiProductData, path = join(f.root, 'Synthetic media.mp4'), bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 123)
    writeFileSync(path, bytes)
    const reads = vi.spyOn(f.ctx.fs, 'readByteRange')
    const value = async (capability_id, args) => {
      const result = await executeToolCall(f.handle.agent.ctx.tools, { callId: `synthetic-file-${capability_id}`, name: 'eleckoi_call_capability', arguments: { capability_id, arguments: args },
        agent: f.handle.agent, signal: new AbortController().signal })
      expect(result.isError, JSON.stringify(result)).not.toBe(true)
      return JSON.parse(result.content[0].text).value
    }
    const imported = await value('assets.import_file', { file_path: path, expectedRevision: 0, folderId: null })
    expect(reads.mock.calls.map(call => call[1].length)).toEqual([1024 * 1024, 1024 * 1024, 17])
    expect(imported.items[0].reference).toBe(`asset://${imported.importedIds[0]}`)
    expect(imported.items[0].size).toBe(bytes.length)
    expect(JSON.stringify(imported)).not.toContain(path)
    const source = join(f.root, 'Synthetic page.html')
    writeFileSync(source, '<html><head><meta name="eleckoi-author-api" content="0.1.0"></head><body>Synthetic independent page</body></html>')
    const project = await value('frontends.import_file', { file_path: source, expectedRevision: 0 })
    expect(project.selectedProjectId).toBe(null)
    expect(project.projects[0].scope).toBe('character')
    expect((await value('frontends.read_file', { projectId: project.importedProjectIds[0] })).content).toContain('Synthetic independent page')
    expect(data.characterAssets().list(f.character.id).items).toHaveLength(1)
    reads.mockRestore()
  })

  it.each(['source', 'role', 'catalog'])('cancels workspace asset publication when the %s changes during import', async changed => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') }, true, { spill: true })
    const data = f.ctx.eleckoiProductData, path = join(f.root, 'Synthetic changing.mp4')
    writeFileSync(path, Buffer.alloc(1024 * 1024 + 7, 9))
    data.createCharacter({ id: 'synthetic-file-peer', name: 'Synthetic file peer' })
    const fs = f.ctx.fs, read = fs.readByteRange.bind(fs); let changedOnce = false
    const spy = vi.spyOn(fs, 'readByteRange').mockImplementation(async (...args) => {
      const result = await read(...args)
      if (!changedOnce) {
        changedOnce = true
        if (changed === 'source') writeFileSync(path, 'Synthetic changed source')
        if (changed === 'role') f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: 'synthetic-file-peer' }, { ignorable: true })
        if (changed === 'catalog') data.characterAssets().createFolder(f.character.id, 'Synthetic concurrent folder', null)
      }
      return result
    })
    const result = await executeToolCall(f.handle.agent.ctx.tools, { callId: `synthetic-file-change-${changed}`, name: 'eleckoi_call_capability',
      arguments: { capability_id: 'assets.import_file', arguments: { file_path: path, expectedRevision: 0 } }, agent: f.handle.agent, signal: new AbortController().signal })
    expect(result.isError).toBe(true)
    expect(data.characterAssets().list(f.character.id).items).toEqual([])
    expect(data.characterAssets().list('synthetic-file-peer').items).toEqual([])
    expect(readdirSync(join(data.characterAssets().root, 'uploads'))).toEqual([])
    spy.mockRestore()
  })
  it('discovers a partial setting edit and replaces one chapter through the native model loop without resending the full body', async () => {
    const prefix = 'Synthetic act one stays intact.\r\n'.repeat(1000), suffix = '\r\nSynthetic act five stays intact.'.repeat(1000)
    const old_string = '第四幕：旧情节𠮷', new_string = '第四幕：新情节 $& $1 $$ 𠮷'
    const entryId = 'synthetic-partial-story'
    const f = await fixture(async function* (request, step) {
      const result = step > 1 ? JSON.parse(request.messages.findLast(message => message.role === 'tool').content[0].text) : undefined
      let name = 'eleckoi_call_capability', args
      if (step === 1) {
        name = 'eleckoi_describe_toolset'
        args = { toolset_id: 'settings', operation_ids: ['settings.read', 'settings.edit'], include_schema: true }
      } else if (step === 2) {
        const edit = result.operations.find(operation => operation.id === 'settings.edit')
        expect(edit.inputSchema.required).toEqual(['id', 'old_string', 'new_string'])
        expect(edit.inputSchema.additionalProperties).toBe(false)
        expect(result.toolset.guide.join('\n')).toContain('无需重传整条正文')
        args = { capability_id: 'settings.read', arguments: { id: entryId } }
      } else if (step === 3) {
        expect(result.value.content).toBe(prefix + old_string + suffix)
        args = { capability_id: 'settings.edit', arguments: { id: entryId, old_string, new_string } }
        expect(JSON.stringify(args).length).toBeLessThan(300)
      } else {
        expect(result.value).toEqual({ id: entryId, changed: true, replacements: 1 })
        expect(JSON.stringify(result).length).toBeLessThan(200)
        yield* text('Synthetic partial edit completed'); return
      }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synthetic-partial-edit-${step}`, name, arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    })
    const data = f.ctx.eleckoiProductData, library = data.readSettingLibrary(f.character.id)
    data.saveSettingLibrary(f.character.id, { ...library, entries: [...library.entries, { ...emptyEntry(entryId), title: 'Synthetic long story', content: prefix + old_string + suffix }] })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Only replace act four and keep every other character' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    expect(f.requests).toHaveLength(4)
    expect(data.readSettingLibrary(f.character.id).entries.find(entry => entry.id === entryId).content).toBe(prefix + new_string + suffix)
    await f.reopen()
    expect(data.readSettingLibrary(f.character.id).entries.find(entry => entry.id === entryId).content).toBe(prefix + new_string + suffix)
  })
  it.each(['glob', 'grep', 'read'])('continues every byte of overflowing preset %s results through the existing creator reader', async operation => {
    const spills = [], marker = operation === 'read' ? '末尾𠮷' : 'Volume 1000'
    let complete = '', pages = 0, searched = false
    const f = await fixture(async function* (request, step) {
      const locator = spills[0]?.ref.locator
      let args
      if (step === 1) args = { capability_id: `presetPrompts.${operation}`, arguments: operation === 'read' ? { paths: ['Long'] } : operation === 'grep' ? { pattern: 'Synthetic tail' } : {} }
      else if (step === 2) {
        expect(request.messages.findLast(message => message.role === 'tool').content[0].text).toContain(locator)
        args = { result: { file_path: locator, offset: 0, limit: 32_771 } }
      } else {
        const page = JSON.parse(request.messages.findLast(message => message.role === 'tool').content[0].text)
        expect(page.kind).toBe('tool_result_page')
        if (page.matches) {
          expect(page.matches.some(hit => hit.text.includes(marker))).toBe(true)
          searched = true
        } else {
          complete += page.content; pages++
          if (page.next_offset !== null) args = { result: { file_path: locator, offset: page.next_offset, limit: 32_771 } }
          else {
            expect(complete).toBe(spills[0].original)
            const value = JSON.parse(complete).value
            if (operation === 'read') expect(value.files[0].content.endsWith(marker)).toBe(true)
            else expect((value.files ?? value.matches).at(-1).path).toBe(marker)
            args = { result: { file_path: locator, query: marker } }
          }
        }
      }
      if (!args) { yield* text('Synthetic continuation completed'); return }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synthetic-prompt-page-${step}`, name: 'eleckoi_call_capability', arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }, true, { spill: true })
    const data = f.ctx.eleckoiProductData, preset = data.readAgentPreset('agent-preset-creator')
    const entries = operation === 'read'
      ? [{ ...emptyEntry('synthetic-long'), title: 'Long', content: '开始|' + '合成大正文𠮷'.repeat(12_000) + marker, triggerMode: 'agent_tool' }]
      : Array.from({ length: 1001 }, (_, index) => ({ ...emptyEntry(`synthetic-page-${index}`), title: `Volume ${index}`, content: `Synthetic tail ${index}`, triggerMode: 'agent_tool' }))
    data.saveAgentPreset({ ...preset, entries: [...preset.entries, ...entries] })
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: preset.id, characterId: '' }, { ignorable: true })
    const saveText = f.ctx.spillStore.saveText.bind(f.ctx.spillStore)
    const save = vi.spyOn(f.ctx.spillStore, 'saveText').mockImplementation(async input => {
      const ref = await saveText(input); spills.push({ ref, original: input.content }); return ref
    })
    cleanups.push(() => save.mockRestore())
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic read and continue all preset prompts' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    expect(save).toHaveBeenCalledTimes(1)
    expect(pages).toBeGreaterThan(1)
    expect(searched).toBe(true)
    await f.reopen()
    const resumed = await executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-resumed-prompt-result', name: 'eleckoi_call_capability', arguments: { result: { file_path: spills[0].ref.locator, query: marker } }, agent: f.handle.agent, signal: new AbortController().signal })
    expect(resumed.isError, JSON.stringify(resumed)).not.toBe(true)
    expect(JSON.parse(resumed.content[0].text).matches.some(hit => hit.text.includes(marker))).toBe(true)
  })
  it('reads its own virtual preset prompts through creator capabilities without a character or roleplay tools', async () => {
    const optional = 'Synthetic optional text. <% literal template markers %>\n' + 'Long optional body\n'.repeat(2500)
    const f = await fixture(async function* (_request, count) {
      if (count === 1) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'synthetic-preset-read', name: 'eleckoi_call_capability', arguments: JSON.stringify({ capability_id: 'presetPrompts.read', arguments: { paths: ['Synthetic directory/Optional'] } }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text('Synthetic completed reading')
    })
    const data = f.ctx.eleckoiProductData, preset = data.readAgentPreset('agent-preset-creator')
    const group = { id: 'synthetic-prompt-dir', name: 'Synthetic directory', parentId: '', order: 1, treeViewOrder: 1, createdAt: 'synthetic', updatedAt: 'synthetic' }
    data.saveAgentPreset({ ...preset, groups: [group], entries: [...preset.entries,
      { ...emptyEntry('synthetic-required'), title: 'Required', content: 'Synthetic required body', groupId: group.id, triggerMode: 'agent_tool', agentReadStrategy: 'required' },
      { ...emptyEntry('synthetic-optional'), title: 'Optional', content: optional, groupId: group.id, triggerMode: 'agent_tool', agentSelectionHint: 'Synthetic discovery hint' },
      { ...emptyEntry('synthetic-disabled'), title: 'Disabled', content: 'Must stay hidden', triggerMode: 'agent_tool', enabled: false },
      ...Array.from({ length: 1001 }, (_, index) => ({ ...emptyEntry(`synthetic-volume-${index}`), title: `Volume ${index}`, content: `Synthetic tail ${index}`, groupId: group.id, triggerMode: 'agent_tool' })),
    ] })
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: preset.id, characterId: '' }, { ignorable: true })
    const execute = (capability_id, args) => executeToolCall(f.handle.agent.ctx.tools, { callId: `synthetic-${capability_id}`, name: 'eleckoi_call_capability', arguments: { capability_id, arguments: args }, agent: f.handle.agent, signal: new AbortController().signal })
    const readValue = result => { expect(result.isError, JSON.stringify(result)).not.toBe(true); return JSON.parse(result.content.find(item => item.type === 'text').text).value }
    const catalog = readValue(await execute('presetPrompts.glob', { pattern: 'no-match' }))
    expect(catalog.files).toEqual([]); expect(catalog).not.toHaveProperty('required_entries')
    const hint = readValue(await execute('presetPrompts.grep', { pattern: 'discovery hint', path: group.name }))
    expect(hint.matches.map(item => item.path)).toEqual(['Synthetic directory/Optional'])
    expect(readValue(await execute('presetPrompts.glob', {})).files).toHaveLength(1002)
    expect(readValue(await execute('presetPrompts.grep', { pattern: '^Synthetic tail 1000$' })).matches.map(item => item.path)).toEqual(['Synthetic directory/Volume 1000'])
    const before = data.readAgentPreset(preset.id)
    for (const args of [{ paths: ['../outside'] }, { paths: ['Disabled'] }, { paths: ['Synthetic directory/Required'] }, { paths: ['Synthetic directory/Optional'], presetId: 'other' }]) expect((await execute('presetPrompts.read', args)).isError).toBe(true)
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Read the current preset prompts' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    const serialized = JSON.stringify(f.requests[0].messages)
    expect(serialized).toContain('Synthetic required body'); expect(serialized).not.toContain('Synthetic optional text.')
    expect(JSON.stringify(f.requests[0].messages.filter(message => message.role === 'system'))).toContain('Synthetic required body')
    expect(serialized).not.toContain('[Setting #S')
    expect(f.requests[0].tools.map(item => item.name).sort()).toEqual(['eleckoi_call_capability', 'eleckoi_describe_toolset', 'eleckoi_list_toolsets'])
    const event = f.handle.agent.session.snapshotEvents().find(event => event.type === 'tool/result' && event.data.callId === 'synthetic-preset-read')
    const body = JSON.stringify(event?.data ?? f.requests[1].messages.filter(message => message.role === 'tool'))
    expect(body).toContain('tool_result'); expect(body).not.toContain('Synthetic required body')
    expect(body).toContain('literal template markers'); expect(body).toContain('Long optional body')
    expect(JSON.stringify(f.requests[1].messages)).toContain('literal template markers')
    expect(data.readAgentPreset(preset.id)).toEqual(before)
    await f.reopen()
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Read again after reopen' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(JSON.stringify(f.requests.at(-1).messages.filter(message => message.role === 'system'))).toContain('Synthetic required body')
    data.saveAgentPreset({ ...before, entries: before.entries.map(item => item.id === 'synthetic-optional' ? { ...item, content: 'Changed since assembly' } : item) })
    const fresh = readValue(await execute('presetPrompts.read', { paths: ['Synthetic directory/Optional'] })).files[0]
    expect(fresh).toMatchObject({ content_delivery: 'tool_result', content: 'Changed since assembly' })
  })
  it('keeps studio preset instructions first and replaces an old contaminated prompt after reopen', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const preset = f.ctx.eleckoiProductData.readAgentPreset('agent-preset-creator')
    const entry = preset.entries.find(entry => entry.position === 'instructions' && entry.triggerMode === 'always')
    expect(entry).toBeDefined()
    const system = messages => messages.filter(message => message.role === 'system').flatMap(message => message.content).filter(block => block.type === 'text').map(block => block.text).join('\n\n')
    const oldInstructions = 'Start each turn by checking <roleplay_output_protocol>. Call eleckoi_roleplay_reply.'
    const removeOldInstructions = f.handle.agent.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembly = await next()
      return { ...assembly, sections: [...assembly.sections, { name: 'synthetic-legacy-prompt', order: 1, text: oldInstructions, interpolate: false }] }
    })
    for (const [index, value] of ['Synthetic custom {{literal}} first', 'Synthetic changed first'].entries()) {
      f.ctx.eleckoiProductData.updateAgentPresetEntries(preset.id, [{ id: entry.id, changes: { enabled: true, content: value } }])
      if (index) {
        removeOldInstructions()
        await f.reopen()
      }
      f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic input' }], source: { kind: 'user' } }))
      await f.handle.agent.whenIdle()
      expect(f.handle.agent.session.snapshotEvents().findLast(event => event.type === 'turn/end').data.reason).toEqual({ kind: 'completed' })
      const actual = system(f.requests.at(-1).messages)
      expect(actual.slice(0, value.length + 2)).toBe(value + '\n\n')
      expect(actual.split(value)).toHaveLength(2)
      const prompts = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'system/message')
      expect(system([prompts[0].data.message])).toContain(oldInstructions)
      expect(system([prompts.at(-1).data.message])).toBe(actual)
      if (index) expect(actual).not.toMatch(/roleplay_output_protocol|eleckoi_roleplay_reply|当前预设已关闭角色扮演正文/)
    }
  })
  it.each(['spawn', 'fork'])('runs a first-turn %s child with its Studio binding and selected model', async provider => {
    const f = await fixture(async function* (options, step) {
      if (options.model === 'synthetic') { yield* text('合成父会话收尾'); return }
      expect(options.model).toBe('synthetic-child')
      expect(JSON.stringify(options.messages)).toContain('合成编辑目标')
      expect(JSON.stringify(options.messages.filter(message => message.role === 'system'))).not.toMatch(/roleplay_output_protocol|eleckoi_roleplay_reply/)
      if (step === 1) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'synthetic-child-read', name: 'eleckoi_call_capability',
          arguments: JSON.stringify({ capability_id: 'character.read', arguments: {} }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else {
        const result = options.messages.find(message => message.role === 'tool' && message.toolCallId === 'synthetic-child-read')
        expect(JSON.stringify(result)).toContain('synthetic-character')
        yield* text('合成子代理已完成')
      }
    }, true, { subagents: true })
    const activation = await f.ctx.subagents.startActivation({
      provider, label: '合成子任务', delivery: 'caller', signal: new AbortController().signal,
      parent: f.handle.agent, prompt: [{ type: 'text', text: '合成独立任务' }], agentOptions: { model: 'synthetic-child' },
    })
    cleanups.push(() => activation.dispose())
    const result = await activation.result
    expect(result.stopReason).toBe('completed')
    expect(JSON.stringify(result.output)).toContain('合成子代理已完成')
    expect(f.requests).toHaveLength(2)
    const stored = readDshSessionLog(join(f.root, 'sessions'), activation.childId)
    expect(stored.events.filter(event => event.type === CREATOR_STUDIO_EVENT).map(event => event.data))
      .toEqual([{ presetId: 'agent-preset-creator', characterId: f.character.id }])
    expect(stored.events.find(event => event.type === 'tool/result').data.isError).not.toBe(true)
    await f.ctx.subagents.sendMessage(f.handle.agent, activation.childId, [{ type: 'text', text: '合成恢复后继续' }], { signal: new AbortController().signal })
    await f.ctx.subagents.waitForTreeWork(f.handle.agent)
    await f.handle.agent.whenIdle()
    const resumed = readDshSessionLog(join(f.root, 'sessions'), activation.childId)
    expect(resumed.events.filter(event => event.type === CREATOR_STUDIO_EVENT)).toHaveLength(1)
    expect(resumed.events.findLast(event => event.type === 'turn/end').data.reason).toEqual({ kind: 'completed' })
  })

  it('waits for regex EJS computation in the actual authoring tool and preserves the rule library', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const before = f.ctx.eleckoiProductData.readRegexRules(f.character.id)
    const rule = { id: 'synthetic-test-rule', name: 'Synthetic regex EJS', pattern: 'TOKEN', replacement: '<%= await Promise.resolve(getvar("score") * 2) %>',
      targets: ['AiOutput'], enabled: true, displayOnly: true, promptOnly: false, runOnEdit: false, order: 0 }
    const result = await executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-regex-test', name: 'eleckoi_call_capability',
      arguments: { capability_id: 'regex.test', arguments: { text: 'TOKEN', rule, target: 'AiOutput', surface: 'Display', variables: { score: 12 } } },
      agent: f.handle.agent, signal: new AbortController().signal })
    expect(result.isError, JSON.stringify(result)).not.toBe(true)
    expect(JSON.parse(result.content.find(item => item.type === 'text').text).value).toEqual({ output: '24', changed: true, appliesToSurface: true })
    expect(f.ctx.eleckoiProductData.readRegexRules(f.character.id)).toEqual(before)
  })
  it.each([101, 1_001, 10_001])('delivers every one of %i settings and complete large keyword bodies to the next actual Studio model request', async count => {
    const selectedIndexes = [0, Math.floor(count / 2), count - 1]
    const entries = Array.from({ length: count }, (_, index) => ({
      ...emptyEntry(`synthetic-volume-${index}`), title: `合成条目-${index}`,
      content: selectedIndexes.includes(index) ? `开始-${index}|${'合成正文𠮷'.repeat(26_215)}|末尾-${index}` : `合成正文-${index}`,
      agentReadStrategy: 'keyword', keywords: Array.from({ length: selectedIndexes.includes(index) ? 1_501 : 1 }, (_, key) => `合成关键词-${index}-${key}`),
      conditionKeywords: [`合成条件-${index}`], keywordCondition: 'all',
      order: index + 1, treeViewOrder: index + 1,
    }))
    let expectedEntries
    const resultFor = (options, id) => {
      const message = options.messages.find(message => message.role === 'tool' && message.toolCallId === id)
      expect(message, `missing ${id}`).toBeDefined()
      return JSON.parse(message.content.map(block => block.type === 'text' ? block.text : '').join('')).value
    }
    const f = await fixture(async function* (options, step) {
      if (step === 2) {
        const listed = resultFor(options, 'synthetic-volume-list')
        expect(listed.entries).toHaveLength(count)
        expect(listed.entries.map(entry => entry.id)).toEqual(expectedEntries.map(entry => entry.id))
        for (const index of selectedIndexes) {
          expect(listed.entries.find(entry => entry.id === entries[index].id)).toMatchObject({ title: entries[index].title, keywordMatch: true })
        }
      }
      if (step === 3) for (const index of selectedIndexes) {
        const actual = resultFor(options, `synthetic-volume-read-${index}`)
        expect(actual).toEqual(expectedEntries.find(entry => entry.id === entries[index].id))
        expect(actual.content.endsWith(`|末尾-${index}`)).toBe(true)
        expect(actual.keywords.at(-1)).toBe(`合成关键词-${index}-1500`)
      }
      if (step <= 2) {
        const calls = step === 1 ? [{ id: 'synthetic-volume-list', args: { capability_id: 'settings.list', arguments: {} } }]
          : selectedIndexes.map(index => ({ id: `synthetic-volume-read-${index}`, args: { capability_id: 'settings.read', arguments: { id: entries[index].id } } }))
        for (const [index, call] of calls.entries()) {
          yield { type: 'block-start', index, blockType: 'tool-call' }
          yield { type: 'block-end', index, block: { type: 'tool-call', id: call.id, name: 'eleckoi_call_capability', arguments: JSON.stringify(call.args) } }
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text('合成完整读取结束')
    })
    const library = f.ctx.eleckoiProductData.readSettingLibrary(f.character.id)
    expectedEntries = f.ctx.eleckoiProductData.saveSettingLibrary(f.character.id, { ...library, entries: [...library.entries, ...entries] }).entries
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成大量条目与关键词读取测试' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(3)
    expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')).toHaveLength(4)
    expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    if (count === 10_001) for (const api of ['deepseek_messages', 'openai-completions', 'openai-responses']) {
      const wire = await captureSerializedRequest(api, f.requests.at(-1))
      const outputs = api === 'deepseek_messages'
        ? wire.messages.flatMap(message => message.content.filter(block => block.type === 'tool_result').map(block => block.content.map(part => part.text || '').join('')))
        : api === 'openai-completions' ? wire.messages.filter(message => message.role === 'tool').map(message => message.content)
          : wire.input.filter(item => item.type === 'function_call_output').map(item => item.output)
      const values = outputs.map(output => JSON.parse(output).value)
      expect(values, api).toHaveLength(4)
      expect(values.find(value => value.entries)?.entries.map(entry => entry.id), api).toEqual(expectedEntries.map(entry => entry.id))
      for (const index of selectedIndexes) expect(values.find(value => value.id === entries[index].id), api).toEqual(expectedEntries.find(entry => entry.id === entries[index].id))
    }
    await f.reopen()
    const restored = f.ctx.eleckoiProductData.readSettingLibrary(f.character.id).entries
    expect(restored).toEqual(expectedEntries)
    const persistedResults = f.handle.agent.session.deriveMessages().filter(message => message.role === 'tool')
    expect(persistedResults).toHaveLength(4)
    expect(JSON.stringify(persistedResults)).toContain(`合成关键词-${count - 1}-1500`)
  }, 120_000)

  it.each(['manual', 'automatic'])('uses the Studio model reasoning setting for %s compaction and resumes the same summary', async mode => {
    const f = await fixture(async function* (request) {
      if (request.purpose === 'compaction' && request.reasoningEffort !== 'high') throw new Error('Synthetic provider requires its selected reasoning effort')
      yield* text(request.purpose === 'compaction' ? 'Synthetic condensed history.' : 'Synthetic reply.')
    }, true, { compaction: true })
    f.modelParameters.synthetic = { reasoningEffort: 'high' }
    const send = async text => {
      f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await f.handle.agent.whenIdle()
    }
    const originalInput = 'Synthetic history. '.repeat(1800)
    await send(originalInput)
    expect(f.ctx.tokenMeter.measure(f.handle.agent.session).totalTokens).toBeGreaterThan(7000)
    if (mode === 'manual') {
      const commands = f.ctx.commands
      expect(commands.list(f.handle.agent).some(command => command.name === 'compact')).toBe(true)
      const result = await commands.execute(f.handle.agent, '/compact', [], new AbortController().signal)
      expect(result.result.kind, JSON.stringify(result)).toBe('success')
    } else await send('Synthetic continuation.')
    const compactions = f.requests.filter(request => request.purpose === 'compaction')
    expect(compactions).toHaveLength(1)
    expect(JSON.stringify(compactions[0].messages)).toContain(originalInput)
    expect(compactions[0]).toMatchObject({ provider: 'synthetic', model: 'synthetic', reasoningEffort: 'high', maxTokens: 8192 })
    expect(compactions[0].messages.at(-1).content[0].text).toContain('较早的创作工作室对话')
    expect(compactions[0].messages.at(-1).content[0].text).not.toContain('较早的角色扮演对话')
    expect(compactions[0].tools).toEqual(f.handle.agent.session.requestHeader().tools)
    expect(f.handle.agent.session.snapshotEvents().some(event => event.type === 'compaction/end')).toBe(true)
    expect(f.handle.agent.session.snapshotEvents().find(event => event.type === 'compaction/end').data.error).toBeUndefined()
    expect(f.handle.agent.status).toBe('idle')
    await f.reopen()
    expect(f.handle.agent.session.id).toBe('synthetic-studio-session')
    expect(JSON.stringify(f.handle.agent.session.deriveMessages())).toContain('Synthetic condensed history.')
    expect(f.handle.agent.session.snapshotEvents().some(event => event.type === 'user/message' && JSON.stringify(event.data).includes(originalInput))).toBe(true)
    await send('Synthetic resumed continuation.')
    expect(JSON.stringify(f.requests.at(-1).messages)).toContain('Synthetic condensed history.')
  })
  it('uses edited compaction instructions without leaking the template into ordinary requests or another Agent', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic summary.') }, false, { compaction: true })
    const preset = f.ctx.eleckoiProductData.readAgentPreset('agent-preset-creator')
    const template = preset.entries.find(entry => entry.kind === 'history_compaction')
    f.ctx.eleckoiProductData.updateAgentPresetEntries(preset.id, [{ id: template.id, changes: { content: 'Synthetic custom compaction instructions.' } }])
    f.modelParameters.synthetic = { reasoningEffort: 'high' }
    const selection = { current: { provider: 'synthetic', model: 'synthetic', reasoningEffort: 'high' } }
    f.handle.agent.model.select(selection.current)
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic history. '.repeat(100) }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests[0].reasoningEffort).toBe('high')
    expect(JSON.stringify(f.requests[0].messages)).not.toContain('Synthetic custom compaction instructions.')
    const compact = () => f.ctx.commands.execute(f.handle.agent, '/compact', [], new AbortController().signal)
    const customized = await compact()
    expect(customized.result.kind, JSON.stringify(customized)).toBe('success')
    expect(f.requests.at(-1)).toMatchObject({ purpose: 'compaction', reasoningEffort: 'high' })
    expect(f.requests.at(-1).messages.at(-1).content[0].text).toContain('Synthetic custom compaction instructions.')
    f.ctx.eleckoiProductData.updateAgentPresetEntries(preset.id, [{ id: template.id, changes: { enabled: false } }])
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic newer history. '.repeat(100) }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect((await compact()).result.kind).toBe('success')
    expect(f.requests.at(-1).messages.at(-1).content[0].text).not.toContain('Synthetic custom compaction instructions.')
    expect(f.requests.at(-1).reasoningEffort).toBe('high')
    const peer = await f.ctx.agents.create({ sessionId: SessionId('synthetic-compaction-peer'), agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    cleanups.push(() => peer.dispose())
    const request = { provider: 'synthetic', model: 'synthetic', sessionId: peer.agent.id, purpose: 'compaction',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Synthetic peer summary instruction.' }] }], signal: new AbortController().signal }
    await Array.fromAsync(f.ctx.llm.stream(request))
    expect(f.requests.at(-1).messages).toEqual(request.messages)
    expect(f.requests.at(-1).reasoningEffort).toBeUndefined()
    f.modelInfo.synthetic.reasoning.efforts.push({ id: 'low', name: 'Synthetic low effort' })
    await Array.fromAsync(f.ctx.llm.stream({ ...request, sessionId: f.handle.agent.id, reasoningEffort: 'low' }))
    expect(f.requests.at(-1).reasoningEffort).toBe('low')
  })
  it('preserves the conversation and reports a failed summary without committing a replacement', async () => {
    const f = await fixture(async function* (request) {
      if (request.purpose === 'compaction') throw new Error('Synthetic summary service unavailable')
      yield* text('Synthetic reply.')
    }, true, { compaction: true })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic retained history.' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    const before = f.handle.agent.session.deriveMessages()
    const result = await f.ctx.commands.execute(f.handle.agent, '/compact', [], new AbortController().signal)
    expect(result.result.kind).toBe('error')
    expect(f.handle.agent.session.deriveMessages()).toEqual(before)
    const events = f.handle.agent.session.snapshotEvents()
    expect(JSON.stringify(events.find(event => event.type === 'compaction/end').data.error)).toContain('Synthetic summary service unavailable')
    expect(f.handle.agent.status).toBe('idle')
  })
  it('discovers and executes keyword batches and group edits through the actual scoped DSH tool dispatcher', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const execute = (name, args) => executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-authoring-fix', name, arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
    const value = async (capability_id, args) => {
      const result = await execute('eleckoi_call_capability', { capability_id, arguments: args })
      expect(result.isError, JSON.stringify(result)).not.toBe(true)
      return JSON.parse(result.content.find(item => item.type === 'text').text).value
    }
    const guide = await execute('eleckoi_describe_toolset', { toolset_id: 'settings', operation_ids: ['settings.update_many', 'settings.update_group'], include_schema: true })
    expect(guide.isError, JSON.stringify(guide)).not.toBe(true)
    expect(JSON.stringify(guide)).toContain('keyword')
    const folder = await value('settings.create_group', { name: 'Synthetic folder', parentId: '', order: 1, treeViewOrder: 1 })
    const first = await value('settings.create', { title: 'Synthetic first', groupId: folder.id, content: 'Synthetic first content', keywords: ['trigger'] })
    const second = await value('settings.create', { title: 'Synthetic second', content: 'Synthetic second content', keywords: ['trigger'] })
    expect([first.enabled, second.enabled]).toEqual([false, false])
    await value('settings.update_many', { updates: [first, second].map(item => ({ id: item.id, changes: { enabled: true, triggerMode: 'agent_tool', agentReadStrategy: 'keyword' } })) })
    await value('settings.update_group', { id: folder.id, changes: { name: 'Synthetic renamed folder' } })
    await value('character.update', { group: 'Synthetic character group' })
    const library = f.ctx.eleckoiProductData.readSettingLibrary(f.character.id)
    expect(library.entries.filter(item => item.enabled && item.agentReadStrategy === 'keyword').map(item => item.id)).toEqual([first.id, second.id])
    expect(library.groups.find(item => item.id === folder.id).name).toBe('Synthetic renamed folder')
    expect(f.ctx.eleckoiProductData.readCharacters().items.find(item => item.id === f.character.id).group).toBe('Synthetic character group')
    const group = await value('variables.create_object', { name: 'SyntheticGroup', parentId: '', enabled: true, description: '', updateRule: '', dynamicKey: false, order: 1, treeViewOrder: 1 })
    await value('variables.update_object', { id: group.id, changes: { name: 'SyntheticRenamedGroup' } })
    expect(f.ctx.eleckoiProductData.readVariableConfig(f.character.id).objects.find(item => item.id === group.id).name).toBe('SyntheticRenamedGroup')
    await value('variables.remove_object', { id: group.id })
    expect(f.ctx.eleckoiProductData.readVariableConfig(f.character.id).objects.some(item => item.id === group.id)).toBe(false)
  })

  it('allows global configuration without a selected character and refuses preset or unrelated character writes', async () => {
    const f = await fixture(async function* () { yield* text('Synthetic completion') })
    const data = f.ctx.eleckoiProductData, presetId = data.readAgentPresetCatalog().activePresetIds.roleplay
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: '' }, { ignorable: true })
    const records = vi.spyOn(f.ctx.eleckoiProductRecordChanges, 'publish')
    const execute = args => executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-explicit-scope', name: 'eleckoi_call_capability', arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
    const value = async (capability_id, args) => {
      const result = await execute({ capability_id, arguments: args })
      expect(result.isError, JSON.stringify(result)).not.toBe(true)
      return JSON.parse(result.content.find(item => item.type === 'text').text).value
    }
    for (const kind of ['scripts', 'regex']) {
      const state = await value('editorVersions.read', { kind, target: { scope: 'global' } })
      expect(state.library.scope).toBe('global')
      if (kind === 'scripts') await value('editorVersions.save', { kind, documents: [state.document], versions: [state.library] })
      else {
        const current = await value('regex.list', { target: { scope: 'global' } })
        await value('regex.configure', { target: { scope: 'global' }, expectedRevision: current.revision, enabled: false })
      }
      const document = kind === 'regex' ? data.readRegexEditor({ scope: 'preset', ownerId: presetId }) : data.readScriptLibrary('preset', presetId)
      for (const args of [
        { capability_id: 'editorVersions.read', arguments: { kind, target: { scope: 'preset', presetId } } },
        { capability_id: 'editorVersions.save', arguments: { kind, documents: [document], versions: [] } },
        { capability_id: `${kind}.list`, arguments: { target: { scope: 'preset', presetId } } },
      ]) expect((await execute(args)).isError).toBe(true)
    }
    const unknown = await execute({ capability_id: 'presetScripts.save', arguments: { presetId } })
    expect(unknown.isError).toBe(true)
    expect(JSON.stringify(unknown)).toContain('未知创作操作')
    expect(records).not.toHaveBeenCalled()
    for (const args of [
      { capability_id: 'editorVersions.read', arguments: { kind: 'regex', target: { scope: 'character' } } },
      { capability_id: 'editorVersions.save', arguments: { kind: 'scripts', documents: [data.readScriptLibrary('character', f.character.id)], versions: [] } },
    ]) {
      const result = await execute(args)
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('character.list')
    }
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: f.character.id }, { ignorable: true })
    data.createCharacter({ id: 'synthetic-unrelated-owner', name: 'Synthetic unrelated owner' })
    const denied = await execute({ capability_id: 'editorVersions.save', arguments: { kind: 'scripts', documents: [data.readScriptLibrary('character', 'synthetic-unrelated-owner')], versions: [] } })
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied)).toContain('不属于当前编辑角色')
    records.mockRestore()
  })

  it('rejects writes from a model request whose selected role changed before the tools execute', async () => {
    let f, target, snapshots
    f = await fixture(async function* (_options, request) {
      if (request !== 1) { yield* text('Synthetic stopped after selection change'); return }
      const data = f.ctx.eleckoiProductData
      f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: target.id }, { ignorable: true })
      const calls = [
        { capability_id: 'settings.update', arguments: { id: 'synthetic-same-entry', changes: { content: 'Unexpected role overwrite' } } },
        { capability_id: 'scripts.configure', arguments: { expectedRevision: data.readScriptLibrary('character', target.id).revision, changes: { enabled: true } } },
        { capability_id: 'regex.configure', arguments: { expectedRevision: data.readRegexLibrary('character', target.id).revision, enabled: false } },
      ]
      for (let index = 0; index < calls.length; index++) {
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'block-end', index, block: { type: 'tool-call', id: `synthetic-switched-${index}`, name: 'eleckoi_call_capability', arguments: JSON.stringify(calls[index]) } }
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    })
    const data = f.ctx.eleckoiProductData
    target = data.createCharacter({ id: 'synthetic-switched-role', name: 'Synthetic switched role' }).items.find(item => item.id === 'synthetic-switched-role')
    snapshots = [f.character.id, target.id].map(characterId => ({
      settings: data.saveSettingLibrary(characterId, { ...data.readSettingLibrary(characterId), entries: [{ ...emptyEntry('synthetic-same-entry'), title: 'Synthetic same identity', content: `Synthetic original ${characterId}` }] }),
      scripts: data.readScriptLibrary('character', characterId), regex: data.readRegexLibrary('character', characterId),
    }))
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic pending role changes' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    const results = f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(3)
    for (const result of results) { expect(result.data.message.isError).toBe(true); expect(JSON.stringify(result.data)).toContain('编辑角色已切换') }
    for (const [index, characterId] of [f.character.id, target.id].entries()) {
      expect(data.readSettingLibrary(characterId)).toEqual(snapshots[index].settings)
      expect(data.readScriptLibrary('character', characterId)).toEqual(snapshots[index].scripts)
      expect(data.readRegexLibrary('character', characterId)).toEqual(snapshots[index].regex)
    }
    expect(JSON.stringify(f.requests.at(-1).messages)).toContain(target.id)
  })

  it('does not offer creation when the creator tool group is disabled', async () => {
    const f = await fixture(async function* () { yield* text('合成普通回复') }, false)
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: '' }, { ignorable: true })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成输入' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(1)
    expect(f.requests[0].tools).toBeUndefined()
    expect(JSON.stringify(f.requests[0].messages)).not.toContain('character.create')
  })
  it('creates its own editing target without a binding, continues authoring and persists only that Session binding', async () => {
    const f = await fixture(async function* (_options, request) {
      if (request <= 2) {
        const args = request === 1 ? { capability_id: 'character.create', arguments: { name: '合成从零角色' } }
          : { capability_id: 'settings.create', arguments: { title: '合成新目标设定', content: '合成新目标正文' } }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synthetic-create-${request}`, name: 'eleckoi_call_capability', arguments: JSON.stringify(args) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text('合成创作完成')
    })
    const peer = await f.ctx.agents.create({ sessionId: SessionId('synthetic-other-studio-binding'),
      meta: { agentPreset: 'synthetic-studio-preset' }, agentOptions: { provider: 'synthetic', model: 'synthetic' },
      setup: owner => f.ctx.agentPresets.mount(owner, 'synthetic-studio-preset').then(() => {}) })
    cleanups.push(() => peer.dispose())
    const binding = { presetId: 'agent-preset-creator', characterId: f.character.id }
    peer.agent.session.append(CREATOR_STUDIO_EVENT, binding, { ignorable: true })
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { ...binding, characterId: '' }, { ignorable: true })
    const originalSettings = f.ctx.eleckoiProductData.saveSettingLibrary(f.character.id, f.ctx.eleckoiProductData.readSettingLibrary(f.character.id))
    const before = f.ctx.eleckoiProductData.readCharacters()
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '从零创建合成角色并写设定' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    const state = f.projection.stateOf(f.handle.agent.session)
    expect(state.characterId).not.toBe('')
    expect(state.characterId).not.toBe(f.character.id)
    const created = f.ctx.eleckoiProductData.readCharacters().items.find(item => item.id === state.characterId)
    expect(created).toMatchObject({ name: '合成从零角色', avatar: '' })
    expect(f.ctx.eleckoiProductData.readSettingLibrary(state.characterId).entries).toEqual(expect.arrayContaining([expect.objectContaining({ title: '合成新目标设定' })]))
    expect(f.ctx.eleckoiProductData.readSettingLibrary(f.character.id)).toEqual(originalSettings)
    expect(f.ctx.eleckoiProductData.readCharacters().active_character_id).toBe(before.active_character_id)
    expect(f.projection.stateOf(peer.agent.session)).toEqual(binding)
    expect(JSON.stringify(f.requests[1].messages)).toContain(created.id)
    expect(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'tool/result').every(event => !event.data.isError)).toBe(true)
    const peerCreated = await executeToolCall(peer.agent.ctx.tools, { callId: 'synthetic-peer-create', name: 'eleckoi_call_capability',
      arguments: { capability_id: 'character.create', arguments: { name: '合成另一工作室新角色' } }, agent: peer.agent, signal: new AbortController().signal })
    expect(peerCreated.isError).not.toBe(true)
    const peerState = f.projection.stateOf(peer.agent.session)
    expect(peerState.characterId).not.toBe(binding.characterId)
    expect(peerState.characterId).not.toBe(state.characterId)
    expect(f.projection.stateOf(f.handle.agent.session)).toEqual(state)
    await f.reopen()
    expect(f.projection.stateOf(f.handle.agent.session)).toEqual(state)
  })
  it('uses saved parameters for the selected Studio model without applying them to a roleplay Agent', async () => {
    const f = await fixture(async function* () { yield* text('合成回复') })
    f.modelParameters.synthetic = { temperature: 0.4, topP: 0.9, reasoningEffort: 'high' }
    const selection = { current: { provider: 'synthetic', model: 'synthetic' }, assembled: undefined }
    f.handle.agent.model.select(selection.current)
    const disposeSelection = () => {}
    cleanups.push(disposeSelection)
    const roleplay = await f.ctx.agents.create({ sessionId: SessionId('synthetic-parameter-roleplay'),
      agentOptions: { provider: 'synthetic', model: 'synthetic' }, setup(owner) {
        owner.on('agent/request', async (_payload, next) => ({ ...await next(), temperature: 0.7, topP: 0.5 }))
      } })
    cleanups.push(() => roleplay.dispose())
    const send = async handle => {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成参数输入' }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
    }
    await send(f.handle); await send(roleplay)
    expect(f.requests.find(request => request.sessionId === f.handle.agent.id), JSON.stringify(f.handle.agent.session.snapshotEvents().at(-1))).toMatchObject({ temperature: 0.4, topP: 0.9, reasoningEffort: 'high', maxTokens: 1024 })
    expect(f.requests.find(request => request.sessionId === roleplay.agent.id)).toMatchObject({ temperature: 0.7, topP: 0.5 })
    f.modelParameters['synthetic-peer'] = { temperature: 0.2, topP: 0.8 }
    f.modelInfo['synthetic-peer'] = { defaultMaxTokens: 512 }
    selection.current = { provider: 'synthetic', model: 'synthetic-peer' }
    f.handle.agent.model.select(selection.current)
    await send(f.handle)
    expect(f.requests.at(-1)).toMatchObject({ model: 'synthetic-peer', temperature: 0.2, topP: 0.8, maxTokens: 512 })
    expect(f.requests.at(-1).reasoningEffort).toBeUndefined()
    f.modelParameters['synthetic-peer'] = {}
    await send(f.handle)
    expect(f.requests.at(-1).temperature).toBeUndefined()
    expect(f.requests.at(-1).topP).toBeUndefined()
  })
  it('leaves roleplay requests and tools unchanged while a standing studio preset is active', async () => {
    const f = await fixture(async function* () { yield* text('合成回复') })
    await f.ctx.agentPresets.register({ id: 'synthetic-roleplay-preset', plugins: [] })
    const roleplay = await f.ctx.agents.create({ sessionId: SessionId('synthetic-roleplay-session'),
      meta: { agentPreset: 'synthetic-roleplay-preset' }, agentOptions: { provider: 'synthetic', model: 'synthetic' },
      async setup(owner) {
        await f.ctx.agentPresets.mount(owner, 'synthetic-roleplay-preset')
        owner.tools.register(defineTool({ name: 'eleckoi_read_variables', description: '合成角色变量读取', parameters: {},
          output: { schema: { type: 'object', additionalProperties: true }, render: () => [] }, execute: () => ({}) }))
      } })
    cleanups.push(() => roleplay.dispose())
    for (const handle of [f.handle, roleplay]) handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成输入' }], source: { kind: 'user' } }))
    await Promise.all([f.handle.agent.whenIdle(), roleplay.agent.whenIdle()])
    const request = f.requests.find(item => item.sessionId === roleplay.agent.id)
    expect(request).toBeDefined()
    expect(request.tools.map(item => item.name)).toEqual(['eleckoi_read_variables'])
    expect(request.messages).toEqual(roleplay.agent.session.deriveMessages().filter(message => message.role !== 'assistant'))
    expect(JSON.stringify(request.messages)).not.toContain('当前编辑目标')
    expect(roleplay.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    expect(f.requests.find(item => item.sessionId === f.handle.agent.id).tools.map(item => item.name)).toEqual(expect.arrayContaining(['eleckoi_call_capability']))
  })
  it('keeps concurrently mounted studio presets and their editing targets separate after resume', async () => {
    const counts = new Map()
    const f = await fixture(async function* (options) {
      const count = (counts.get(options.sessionId) ?? 0) + 1
      counts.set(options.sessionId, count)
      if (count === 1) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: `synthetic-read-${options.sessionId}`, name: 'eleckoi_call_capability',
          arguments: JSON.stringify({ capability_id: 'character.read', arguments: {} }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text('合成回复')
    })
    const preset = f.ctx.eleckoiProductData.createAgentPreset('合成另一创作预设', '', 'creator')
    const primaryPreset = f.ctx.eleckoiProductData.readAgentPreset('agent-preset-creator')
    for (const [item, content] of [[primaryPreset, 'Synthetic primary-only prompt'], [preset, 'Synthetic peer-only prompt']]) {
      f.ctx.eleckoiProductData.saveAgentPreset({ ...item, entries: [...item.entries, { ...emptyEntry(`synthetic-own-${item.id}`), title: 'Own prompt', content, triggerMode: 'agent_tool' }] })
    }
    const target = f.ctx.eleckoiProductData.createCharacter({ id: 'synthetic-peer-character', name: '合成另一编辑目标' }).items.find(item => item.id === 'synthetic-peer-character')
    await f.ctx.agentPresets.register({ id: 'synthetic-peer-preset', plugins: [{ id: 'creator', name: 'cordis:synthetic-studio-agent', config: { presetId: preset.id, creatorTools: true } }] })
    const peer = await f.ctx.agents.create({ sessionId: SessionId('synthetic-peer-session'), meta: { agentPreset: 'synthetic-peer-preset' },
      agentOptions: { provider: 'synthetic', model: 'synthetic' }, setup: owner => f.ctx.agentPresets.mount(owner, 'synthetic-peer-preset').then(() => {}) })
    cleanups.push(() => peer.dispose())
    peer.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: preset.id, characterId: target.id }, { ignorable: true })
    for (const handle of [f.handle, peer]) handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成读取请求' }], source: { kind: 'user' } }))
    await Promise.all([f.handle.agent.whenIdle(), peer.agent.whenIdle()])
    for (const [agent, character, other] of [[f.handle.agent, f.character, target], [peer.agent, target, f.character]]) {
      const request = f.requests.find(item => item.sessionId === agent.id)
      expect(request).toBeDefined()
      const instructions = JSON.stringify(request.messages)
      expect(instructions).toContain(character.name)
      expect(instructions).not.toContain(other.name)
      const result = agent.session.snapshotEvents().find(event => event.type === 'tool/result')
      expect(result.data.isError).not.toBe(true)
      expect(JSON.stringify(result.data)).toContain(character.name)
      expect(JSON.stringify(result.data)).not.toContain(other.name)
      expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data.reason).toEqual({ kind: 'completed' })
    }
    const readOwnPrompt = async handle => {
      const result = await executeToolCall(handle.agent.ctx.tools, { callId: `synthetic-own-${handle.agent.id}`, name: 'eleckoi_call_capability', arguments: { capability_id: 'presetPrompts.read', arguments: { paths: ['Own prompt'] } }, agent: handle.agent, signal: new AbortController().signal })
      expect(result.isError, JSON.stringify(result)).not.toBe(true)
      return JSON.parse(result.content.find(item => item.type === 'text').text).value.files[0].content
    }
    expect(await readOwnPrompt(f.handle)).toBe('Synthetic primary-only prompt')
    expect(await readOwnPrompt(peer)).toBe('Synthetic peer-only prompt')
    await f.reopen()
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成恢复后输入' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(JSON.stringify(f.requests.at(-1).messages)).toContain(f.character.name)
    expect(JSON.stringify(f.requests.at(-1).messages)).not.toContain(target.name)
    expect(await readOwnPrompt(f.handle)).toBe('Synthetic primary-only prompt')
  })
  it('reports invalid bindings in its own studio scope without failing roleplay requests', async () => {
    const f = await fixture(async function* () { yield* text('合成回复') })
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'synthetic-wrong-binding', characterId: f.character.id }, { ignorable: true })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成输入' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(0)
    expect(JSON.stringify(f.handle.agent.session.snapshotEvents().filter(event => event.type === 'turn/end').at(-1).data)).toContain('缺少正式预设绑定')
    const roleplay = await f.ctx.agents.create({ sessionId: SessionId('synthetic-unbound-roleplay'), agentOptions: { provider: 'synthetic', model: 'synthetic' } })
    cleanups.push(() => roleplay.dispose())
    roleplay.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成角色输入' }], source: { kind: 'user' } }))
    await roleplay.agent.whenIdle()
    expect(f.requests).toHaveLength(1)
    expect(f.requests[0].sessionId).toBe(roleplay.agent.id)
  })
  it('regenerates repeatedly on the same Session without retaining an empty completed turn', async () => {
    const f = await fixture(async function* (_options, request) {
      if (request === 1) {
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'synthetic-delete-list-call', name: 'eleckoi_call_capability',
          arguments: JSON.stringify({ capability_id: 'character.read', arguments: {} }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text(`合成回复 ${request}`)
    })
    const first = createUserMessage({ content: [{ type: 'text', text: '合成前一轮' }], source: { kind: 'user' } })
    const last = createUserMessage({ content: [{ type: 'text', text: '合成待重新生成输入' }], source: { kind: 'user' } })
    for (const input of [first, last]) { f.handle.agent.followup(input); await f.handle.agent.whenIdle() }
    const previous = {}
    for (const [key, value] of Object.entries({ ELECKOI_PRESET_ROOT: join(f.root, 'presets'), ELECKOI_PRESET_TEMPLATE_PATH: join(process.cwd(), 'apps/desktop/resources/dsh/agent-preset-template/agent.cordis.yml'), ELECKOI_WORKSPACE_ROOT: f.root })) {
      previous[key] = process.env[key]; process.env[key] = value
    }
    cleanups.push(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value } })
    let service
    const dispose = await installCreatorStudioRuntime({
      sessionQuery: f.ctx.sessionQuery, agents: f.ctx.agents, eleckoiProductData: f.ctx.eleckoiProductData,
      agentPresets: { readDocument: async () => ({ content: '[]' }), register: async () => () => {}, recompose: async () => {} },
      agentDefaultModel: { currentSelection: () => ({ provider: 'synthetic', model: 'synthetic' }) },
      llm: f.ctx.llm, settings: f.ctx.settings, sessionProjections: f.ctx.sessionProjections,
      on: f.ctx.on.bind(f.ctx), get: f.ctx.get.bind(f.ctx),
      provide: (_key, value) => { service = value },
      sessionController: {
        inspect: async () => ({ meta: f.handle.agent.session.header, events: f.handle.agent.session.snapshotEvents() }),
        resolveAgent: async () => { if (!f.ctx.agents.get('synthetic-studio-session')) await f.reopen(); return { agent: f.handle.agent } },
      },
      eleckoiSessionEditor: { transaction: async (_id, run) => run(), rewind: async (id, turn, seq, retain) => {
        await f.close(); return rewindDshSession(join(f.root, 'sessions'), id, turn, seq, retain)
      } },
    }, f.projection)
    cleanups.push(dispose)
    for (let attempt = 0; attempt < 2; attempt++) {
      await service.regenerate('synthetic-studio-session')
      await f.handle.agent.whenIdle()
      const events = f.handle.agent.session.snapshotEvents()
      expect(events.filter(event => event.type === 'turn/end').map(event => event.data)).toEqual([
        { turn: 1, reason: { kind: 'completed' } }, { turn: 2, reason: { kind: 'completed' } },
      ])
      expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'user').map(event => event.data.id)).toEqual([first.id, last.id])
      expect(events.filter(event => event.type === 'assistant/message')).toHaveLength(3)
      const chat = officialChatFixture().replace(events)
      const processes = [...chat.nodes.values()].filter(node => node.kind === 'turn-process')
      expect(processes.filter(node => node.data.turn === 2)).toHaveLength(1)
      expect(processes.every(node => node.data.turn === 1 || node.data.turn === 2)).toBe(true)
      const deletionList = await service.messages('synthetic-studio-session')
      expect(deletionList).toHaveLength(4)
      expect(deletionList.every(message => message.text.trim())).toBe(true)
      expect(f.requests.at(-1).messages.some(message => message.id === first.id)).toBe(true)
    }
    await f.close()
    expect(readDshSessionLog(join(f.root, 'sessions'), 'synthetic-studio-session').header.id).toBe('synthetic-studio-session')
  })
  it.each([false, true])('keeps complete native history in later requests and compaction after reopen=%s', async reopen => {
    const f = await fixture(async function* (_options, request) {
      if (request === 1) {
        yield { type: 'block-start', index: 0, blockType: 'reasoning' }
        yield { type: 'reasoning-delta', index: 0, text: '合成创作分析' }
        yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: '合成创作分析' } }
        yield { type: 'block-start', index: 1, blockType: 'tool-call' }
        yield { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'synthetic-history-call', name: 'eleckoi_call_capability',
          arguments: JSON.stringify({ capability_id: 'character.read', arguments: {} }) } }
        yield { type: 'finish', reason: { kind: 'tool-calls' }, replayState: {
          response: { id: 'synthetic-response' }, blocks: [{ id: 'synthetic-reasoning' }, { id: 'synthetic-tool' }] } }
      } else yield* text('合成创作回复')
    })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '合成第一轮需求' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    const previous = f.handle.agent.session.deriveMessages().filter(message => message.role !== 'system')
    expect(previous.some(message => message.content.some(block => block.type === 'reasoning'))).toBe(true)
    expect(previous.some(message => message.source?.kind === 'tool')).toBe(true)
    if (reopen) await f.reopen()
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '继续合成需求' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(3)
    for (const message of previous) expect(f.requests[2].messages.find(item => item.id === message.id)).toEqual(message)
    expect(f.handle.agent.session.id).toBe('synthetic-studio-session')
    const native = f.handle.agent.session.deriveMessages()
    const tools = f.handle.agent.session.requestHeader().tools
    await Array.fromAsync(f.handle.agent.ctx.llm.stream({
      provider: 'synthetic', model: 'synthetic', sessionId: f.handle.agent.id, purpose: 'compaction',
      messages: [...native, { role: 'user', content: [{ type: 'text', text: 'Synthetic native compaction instruction.' }] }],
      tools, toolHistory: f.handle.agent.session.toolHistory(), maxTokens: 8192,
    }))
    const compact = f.requests.at(-1)
    for (const message of native) expect(compact.messages.find(item => item.id === message.id)).toEqual(message)
    expect(compact.tools).toEqual(tools)
  })
  it('executes a character setting edit through the Agent loop and retains native tool events', async () => {
    const f = await fixture(async function* (options, request) {
      if (request === 1) {
        const call = { type: 'tool-call', id: 'synthetic-call', name: 'eleckoi_call_capability', arguments: JSON.stringify({ capability_id: 'settings.create', arguments: { title: '合成设定', content: '合成正文' } }) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'block-end', index: 0, block: call }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else yield* text('已经保存合成设定。')
    })
    f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: '创建合成设定' }], source: { kind: 'user' } }))
    await f.handle.agent.whenIdle()
    expect(f.requests).toHaveLength(2)
    expect(f.requests[0].tools.map(item => item.name).sort()).toEqual(['eleckoi_call_capability', 'eleckoi_describe_toolset', 'eleckoi_list_toolsets'])
    expect(JSON.stringify(f.requests[0].messages)).toContain('当前编辑目标')
    expect(JSON.stringify(f.requests[0].messages)).not.toContain('<FINAL>')
    expect(f.ctx.eleckoiProductData.readSettingLibrary(f.character.id).entries).toEqual(expect.arrayContaining([expect.objectContaining({ title: '合成设定', content: '合成正文' })]))
    const events = f.handle.agent.session.snapshotEvents()
    expect(events.some(event => event.type === 'tool/result' && !event.data.isError)).toBe(true)
    expect(events.some(event => event.type === 'assistant/message' && JSON.stringify(event.data).includes('已经保存合成设定'))).toBe(true)
  })
  it('diagnoses missing targets and invalid operations without writing another character', async () => {
    const f = await fixture(async function* () { yield* text('合成回复') })
    const execute = args => executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-direct', name: 'eleckoi_call_capability', arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
    const describe = await executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-guide', name: 'eleckoi_describe_toolset', arguments: { toolset_id: 'scripts', operation_ids: ['scripts.create'], include_schema: true }, agent: f.handle.agent, signal: new AbortController().signal })
    expect(describe.isError, JSON.stringify(describe)).not.toBe(true)
    expect(JSON.stringify(describe)).toContain('eleckoi-character-authoring')
    expect(JSON.stringify(describe)).toContain('expectedRevision')
    expect(JSON.stringify(describe)).not.toContain('api.ui.registerButton')
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: '' }, { ignorable: true })
    const initial = f.ctx.eleckoiProductData.readSettingLibrary(f.character.id)
    const before = f.ctx.eleckoiProductData.saveSettingLibrary(f.character.id, initial)
    const missing = await execute({ capability_id: 'settings.create', arguments: { title: '不能保存', content: '合成内容' } })
    expect(missing.isError).toBe(true)
    expect(JSON.stringify(missing)).toContain('character.list')
    const unchanged = f.ctx.eleckoiProductData.readCharacters()
    const malformed = await execute({ capability_id: 'character.create', arguments: { name: '   ' } })
    expect(malformed.isError).toBe(true)
    expect(f.ctx.eleckoiProductData.readCharacters()).toEqual(unchanged)
    expect(f.projection.stateOf(f.handle.agent.session).characterId).toBe('')
    const unknown = await execute({ capability_id: 'character.unknown', arguments: {} })
    expect(unknown.isError).toBe(true)
    expect(JSON.stringify(unknown)).toContain('未知创作操作')
    f.handle.agent.session.append(CREATOR_STUDIO_EVENT, { presetId: 'agent-preset-creator', characterId: f.character.id }, { ignorable: true })
    const invalid = await execute({ capability_id: 'settings.unknown', arguments: {} })
    expect(invalid.isError).toBe(true)
    expect(JSON.stringify(invalid)).toContain('未知创作操作')
    expect(f.ctx.eleckoiProductData.readSettingLibrary(f.character.id)).toEqual(before)
  })

  it.each([false, true])('keeps a Studio conversation usable after its selected character is deleted, reopen=%s', async reopen => {
    const f = await fixture(async function* () { yield* text('Synthetic retained Studio reply') })
    const send = async input => {
      f.handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: input }], source: { kind: 'user' } }))
      await f.handle.agent.whenIdle()
    }
    await send('Synthetic initial Studio input')
    const before = f.handle.agent.session.deriveMessages()
    const data = f.ctx.eleckoiProductData
    data.createCharacter({ id: 'synthetic-surviving-character', name: 'Synthetic unrelated character' })
    data.deleteCharacters([f.character.id])
    if (reopen) await f.reopen()
    await send('Synthetic input after deleting the editing target')
    expect(f.handle.agent.session.id).toBe('synthetic-studio-session')
    expect(f.requests).toHaveLength(2)
    const dialogue = messages => messages.filter(message => message.role !== 'system')
    expect(dialogue(f.handle.agent.session.deriveMessages()).slice(0, dialogue(before).length)).toEqual(dialogue(before))
    expect(f.handle.agent.session.deriveMessages().find(message => message.role === 'system').content).toEqual(f.requests.at(-1).messages.find(message => message.role === 'system').content)
    expect(JSON.stringify(f.requests.at(-1).messages)).toContain('当前编辑目标：未选择角色')
    expect(f.handle.agent.session.snapshotEvents().findLast(event => event.type === 'turn/end').data.reason).toEqual({ kind: 'completed' })
    const execute = args => executeToolCall(f.handle.agent.ctx.tools, { callId: 'synthetic-deleted-target', name: 'eleckoi_call_capability',
      arguments: args, agent: f.handle.agent, signal: new AbortController().signal })
    const missing = await execute({ capability_id: 'character.read', arguments: {} })
    expect(missing.isError).toBe(true)
    expect(JSON.stringify(missing)).toContain('character.list')
    const global = await execute({ capability_id: 'editorVersions.read', arguments: { kind: 'regex', target: { scope: 'global' } } })
    expect(global.isError, JSON.stringify(global)).not.toBe(true)
    const created = await execute({ capability_id: 'character.create', arguments: { name: 'Synthetic replacement editing target' } })
    expect(created.isError, JSON.stringify(created)).not.toBe(true)
    const selected = f.projection.stateOf(f.handle.agent.session)
    expect(selected.characterId).not.toBe(f.character.id)
    expect(selected.characterId).not.toBe('synthetic-surviving-character')
    const read = await execute({ capability_id: 'character.read', arguments: {} })
    expect(read.isError, JSON.stringify(read)).not.toBe(true)
    expect(JSON.parse(read.content.find(item => item.type === 'text').text).value.id).toBe(selected.characterId)
  })
})
