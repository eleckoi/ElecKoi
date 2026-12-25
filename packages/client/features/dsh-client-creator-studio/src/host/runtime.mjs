import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'
import { materializeAgentPreset, readRuntimePresetDefinition, currentRequestSnapshot, applyDisabledPolicy } from '@eleckoi/dsh-client-roleplay'
import { readSessionInspection, requireSessionMessage, sessionMessageText, sessionMessageTurn, productFailure, ELECKOI_FAILURE_CODES } from '@eleckoi/dsh-product-api'
import { CREATOR_STUDIO_EVENT, creatorStudioProjection, creatorStudioStateSchema, resolveCreatorStudioSelection } from './projection.mjs'
import { creatorComposition } from './composition.mjs'

export const CREATOR_RUNTIME_PRESET_ID = 'eleckoi-creator-active'
const legacyPresetId = id => /^eleckoi-creator-[0-9a-f]{64}$/.test(id ?? '')
const selectedPreset = inspection => inspection.events.findLast(event => event.type === 'agent-preset/selected')?.data.agentPreset ?? inspection.meta.agentPreset

/** Studio commands create ordinary DSH Sessions; the official Controller owns their Agent handles. */
export async function installCreatorStudioRuntime(ctx, projection) {
  const template = process.env.ELECKOI_PRESET_TEMPLATE_PATH, presets = process.env.ELECKOI_PRESET_ROOT
  const cwd = process.env.ELECKOI_WORKSPACE_ROOT
  if (!template || !presets || !cwd) throw productFailure(ELECKOI_FAILURE_CODES.internal, 'AI 创作工作室缺少 Host 运行目录。', { what: 'AI 创作工作室的 Host 运行目录' })
  const root = join(presets, 'creator-studio')
  mkdirSync(root, { recursive: true })
  let registration, queue = Promise.resolve()
  const bindings = new WeakMap(), preparedTurns = new WeakMap()
  const serialized = operation => {
    const task = queue.then(operation)
    queue = task.catch(() => undefined)
    return task
  }
  const currentPreset = () => {
    const catalog = ctx.eleckoiProductData.readAgentPresetCatalog()
    const preset = ctx.eleckoiProductData.readAgentPreset(catalog.activePresetIds.creator)
    if (preset.purpose !== 'creator') throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '当前全局预设不是创作预设。', { what: '选择全局创作预设' })
    const disabledGroupIds = preset.toolGroups.filter(group => !group.included || !group.enabled).map(group => group.id)
    for (const groupId of ['builtin:variables', 'builtin:setting-library', 'builtin:roleplay-workflow']) {
      if (!disabledGroupIds.includes(groupId)) disabledGroupIds.push(groupId)
    }
    return { preset, disabledGroupIds }
  }
  const prepareDefinition = async (model = {}) => {
    const { preset, disabledGroupIds } = currentPreset()
    const creator = await ctx.agentPresets.readDocument('cordis')
    const generated = materializeAgentPreset(root, template, { ...preset, versionId: preset.activeVersionId }, { disabledGroupIds }, model,
      { id: CREATOR_RUNTIME_PRESET_ID, plugins: [{ id: 'creator-studio-agent', name: '@eleckoi/dsh-client-creator-studio/agent',
        config: { presetId: preset.id, creatorTools: !disabledGroupIds.includes('builtin:creator') } }],
        transformPlugins: plugins => creatorComposition(creator, plugins, disabledGroupIds) })
    if (registration?.revision !== generated.revision) {
      await registration?.dispose()
      registration = undefined
      const dispose = await ctx.agentPresets.register(readRuntimePresetDefinition(join(root, generated.id, 'preset.json'), generated.id, template))
      registration = { revision: generated.revision, dispose }
    }
    return { ...generated, preset, disabledGroupIds }
  }
  // Warm the preset for ordinary cold Session restoration. An invalid author
  // configuration must not prevent the Studio command service from loading;
  // create/open prepare it again and return the current diagnostic to the caller.
  try { await prepareDefinition({}) }
  catch (error) { ctx.logger.error('AI 创作工作室预设准备失败，创建或打开会话时将返回具体错误。', error) }

  // RETIRE WHEN: supported upgrade, import and rewind sources can no longer
  // select hashed Studio preset IDs. Remove this conversion, legacyPresetId,
  // its open/edit calls, failure retention and generated-directory cleanup together; keep the
  // current-selection helper and global binding. Session identities and history
  // stay, including history interpreted by message projections. Remove the
  // conversion-specific projection replay regression with these calls.
  // First-turn edits can remove every event. Only their already validated
  // pre-edit state may restore a missing Studio marker before Agent resolution.
  const migrateStoredPreset = async (sessionId, restoredState) => {
    const handle = await ctx.sessionPersistence.open(SessionId(sessionId), 'write')
    try {
      const { events } = await handle.read()
      if (!legacyPresetId(selectedPreset({ meta: handle.header, events }))) return
      const previous = events.findLast(event => event.type === CREATOR_STUDIO_EVENT)
      if (!previous && !restoredState) throw productFailure(ELECKOI_FAILURE_CODES.stateMismatch, '旧创作配置缺少工作室会话标记。', { what: '旧创作工作室会话标记' })
      const state = creatorStudioStateSchema.parse(restoredState ?? previous.data)
      const log = checkSessionLog(handle.id, handle.header, events, handle.inheritedEventCount, 'snapshot')
      const session = Session.fromData(new ArraySessionData(log, ctx.sessionData), {
        mode: 'restore', projections: ctx.sessions.messageProjections,
      })
      session.append('agent-preset/selected', { agentPreset: CREATOR_RUNTIME_PRESET_ID })
      const presetId = currentPreset().preset.id
      if (!previous || previous.data.presetId !== presetId || previous.data.characterId !== state.characterId) {
        session.append(CREATOR_STUDIO_EVENT, { ...state, presetId }, { ignorable: true })
      }
      await handle.append(session.snapshotEvents(events.length))
      await handle.flush()
    } finally { await handle.close() }
  }
  const legacyDirectories = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && legacyPresetId(entry.name) && existsSync(join(root, entry.name, 'preset.json')))
  if (legacyDirectories.length) {
    const retainedPresets = new Set()
    for (const stored of await ctx.sessionPersistence.list()) {
      if (!legacyPresetId(stored.header.agentPreset)) continue
      try { await migrateStoredPreset(stored.header.id) }
      catch (error) {
        retainedPresets.add(stored.header.agentPreset)
        ctx.logger.error(`旧创作工作室会话 ${stored.header.id} 升级失败，已保留原记录。`, error)
      }
    }
    for (const entry of legacyDirectories) {
      if (retainedPresets.has(entry.name)) continue
      try {
        const directory = join(root, entry.name), file = join(directory, 'preset.json')
        if (lstatSync(directory).isSymbolicLink() || lstatSync(file).isSymbolicLink()) throw productFailure(ELECKOI_FAILURE_CODES.securityDenied, '旧创作配置目录不能是重定向目录。', { what: '旧创作配置目录', guard: 'creator-preset-directory' })
        readRuntimePresetDefinition(file, entry.name, template)
        unlinkSync(file)
        if (readdirSync(directory).length === 0) rmdirSync(directory)
      } catch (error) { ctx.logger.error(`旧创作工作室预设 ${entry.name} 清理失败，已保留文件。`, error) }
    }
  }
  const bindCurrent = async (agent, state, prepared) => {
    const changed = bindings.get(agent) !== prepared.revision
    if (changed) {
      await ctx.agentPresets.recompose(agent.ctx, CREATOR_RUNTIME_PRESET_ID)
      applyDisabledPolicy(agent.ctx, prepared.disabledGroupIds, ctx.get('tools'))
      bindings.set(agent, prepared.revision)
    }
    if (selectedPreset({ meta: agent.session.header, events: agent.session.snapshotEvents() }) !== CREATOR_RUNTIME_PRESET_ID) {
      agent.session.append('agent-preset/selected', { agentPreset: CREATOR_RUNTIME_PRESET_ID })
    }
    const next = { ...state, presetId: prepared.preset.id }
    if (state.presetId !== next.presetId) agent.session.append(CREATOR_STUDIO_EVENT, next, { ignorable: true })
    return { changed, state: next }
  }
  const stopPreparation = ctx.on('agent/prepare-step', async ({ agent, turn, signal }) => {
    if (agent.session.header.origin === 'subagent') return
    const state = projection.stateOf(agent.session)
    if (!state || preparedTurns.get(agent) === turn) return
    signal.throwIfAborted()
    await serialized(async () => {
      const prepared = await prepareDefinition(await currentRequestSnapshot(ctx, agent.model.current(), agent.session))
      signal.throwIfAborted()
      return bindCurrent(agent, state, prepared)
    })
    preparedTurns.set(agent, turn)
  }, { prepend: true })
  const requireCharacter = characterId => {
    if (characterId && !ctx.eleckoiProductData.readCharacters().items.some(item => item.id === characterId)) throw productFailure(ELECKOI_FAILURE_CODES.characterNotFound, '找不到所选角色。', { what: '角色' })
  }
  const readState = async sessionId => {
    const inspection = await readSessionInspection(ctx, sessionId)
    const event = inspection.events.findLast(item => item.type === CREATOR_STUDIO_EVENT)
    if (!event) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '这不是 AI 创作工作室会话。', { what: 'AI 创作工作室会话' })
    return { inspection, state: resolveCreatorStudioSelection(creatorStudioStateSchema.parse(event.data), ctx.eleckoiProductData.readCharacters().items) }
  }
  const reopenAfterMessageEdit = async (sessionId, inspection, state) => {
    const rewound = await readSessionInspection(ctx, sessionId)
    if (legacyPresetId(selectedPreset(rewound))) await migrateStoredPreset(sessionId, state)
    const resolved = await ctx.sessionController.resolveAgent(sessionId)
    if ('error' in resolved) throw resolved.error
    const { agent } = resolved
    const events = agent.session.snapshotEvents()
    const current = events.findLast(event => event.type === CREATOR_STUDIO_EVENT)?.data
    if (current?.presetId !== state.presetId || current?.characterId !== state.characterId) {
      agent.session.append(CREATOR_STUDIO_EVENT, state, { ignorable: true })
    }
    const title = inspection.events.findLast(event => event.type === 'session/title')?.data
    const currentTitle = events.findLast(event => event.type === 'session/title')?.data
    if (title?.source.kind === 'user' && (currentTitle?.source.kind !== 'user' || currentTitle.title !== title.title)) {
      await ctx.sessionController.rename({ sessionId, title: title.title })
    }
    const selection = inspection.events.findLast(event => event.type === 'model/selection')?.data
    const currentSelection = events.findLast(event => event.type === 'model/selection')?.data
    if (selection && JSON.stringify(selection) !== JSON.stringify(currentSelection)) {
      agent.model.select(selection)
    }
    // These are conversation preferences, independent of the deleted turn.
    // Replay only the already validated pre-edit facts through the Session log.
    for (const type of ['permission/preset', 'sandbox/mode', 'approval/policy']) {
      const previous = inspection.events.findLast(event => event.type === type)
      const current = agent.session.snapshotEvents().findLast(event => event.type === type)
      if (previous && JSON.stringify(previous.data) !== JSON.stringify(current?.data)) agent.session.append(type, previous.data)
    }
    await serialized(async () => bindCurrent(agent, state, await prepareDefinition({})))
  }
  const service = {
    async workspaceDirectory(sessionId, signal) {
      const observation = await ctx.sessionQuery.observeSession(sessionId, { projectionMode: 'none', signal })
      try {
        if (!observation.events.some(item => item.type === CREATOR_STUDIO_EVENT)) {
          throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '这不是 AI 创作工作室会话。', { what: 'AI 创作工作室会话' })
        }
        const cwd = observation.header.cwd
        if (!cwd) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '创作会话未绑定工作区目录。', { what: '工作区目录' })
        const workspace = ctx.workspaceRegistry.list().find(item => item.sessionIds.includes(sessionId))
        return { cwd, ...(workspace ? { registeredPath: ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId) } : {}) }
      } finally { observation[Symbol.dispose]() }
    },
    async list() {
      const { items } = await ctx.sessionController.list({})
      const characters = ctx.eleckoiProductData.readCharacters().items
      const presetId = ctx.eleckoiProductData.readAgentPresetCatalog().activePresetIds.creator
      return items.flatMap(item => {
        if (item.origin === 'subagent') return []
        const state = item.projections?.values?.[creatorStudioProjection.key]
        if (!state) return []
        const pinIndex = ctx.workspaceRegistry.pinnedSessionIds.indexOf(item.sessionId)
        return [{ sessionId: String(item.sessionId), title: item.projections?.values?.title ?? '新对话', updatedAt: item.updatedAt, pinned: pinIndex >= 0, pinIndex,
          ...resolveCreatorStudioSelection(creatorStudioStateSchema.parse(state), characters), presetId }]
      })
    },
    async create(characterId = '', workspaceId) {
      requireCharacter(characterId)
      const workspace = workspaceId === undefined ? undefined : ctx.workspaceRegistry.get(workspaceId)
      if (workspaceId !== undefined && !workspace) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到所选工作区。', { what: '工作区' })
      return serialized(async () => {
        // Creating or opening a Session must leave the model picker reachable
        // even when its saved route has been removed. Resolve it at prepare-step.
        const prepared = await prepareDefinition({})
        const { sessionId } = await ctx.sessionController.create({ sessionId: `session-${randomUUID()}`,
          ...(workspace ? { workspaceId: workspace.id } : { cwd }), agentPreset: prepared.id })
        const agent = ctx.agents.get(sessionId)
        if (!agent) throw productFailure(ELECKOI_FAILURE_CODES.lifecycleNotReady, 'AI 创作工作室 Agent 未完成创建。', { what: 'AI 创作工作室 Agent' })
        bindings.set(agent, prepared.revision)
        agent.session.append(CREATOR_STUDIO_EVENT, { presetId: prepared.preset.id, characterId }, { ignorable: true })
        return { sessionId: String(sessionId), presetId: prepared.preset.id, characterId }
      })
    },
    async open(sessionId) {
      return serialized(async () => {
        const { inspection, state } = await readState(sessionId)
        const live = ctx.agents.get(sessionId)
        if (live?.status === 'running') return { sessionId, ...state }
        if (!registration) await prepareDefinition()
        if (!live && legacyPresetId(selectedPreset(inspection))) await migrateStoredPreset(sessionId)
        const resolved = await ctx.sessionController.resolveAgent(sessionId)
        if ('error' in resolved) throw resolved.error
        if (resolved.agent.status === 'running') return { sessionId, ...state }
        const prepared = await prepareDefinition({})
        const result = await resolved.agent.runMaintenance(() => bindCurrent(resolved.agent, state, prepared))
        return { sessionId, ...result.state }
      })
    },
    async rename(sessionId, title) {
      await readState(sessionId)
      await ctx.sessionController.rename({ sessionId, title })
    },
    async pin(sessionId, pinned) {
      await readState(sessionId)
      if (pinned) await ctx.workspaceRegistry.pinSession(sessionId)
      else await ctx.workspaceRegistry.unpinSession(sessionId)
    },
    async delete(sessionId) {
      // Workspace history also contains ordinary Sessions created before Studio consolidation.
      // Roleplay Sessions and their descendants remain owned by the roleplay deletion flow.
      const protectedIds = new Set(ctx.eleckoiProductData.readConversationCatalog().map(item => item.runtimeSessionId))
      if (protectedIds.has(sessionId)) throw productFailure(ELECKOI_FAILURE_CODES.securityDenied, '角色对话请从消息列表删除。', { what: '角色对话', guard: '角色对话归属' })
      const { items } = await ctx.sessionController.list({})
      for (const item of items) if (item.projections?.values?.agentPreset === 'eleckoi-active') protectedIds.add(item.sessionId)
      let changed = true
      while (changed) {
        changed = false
        for (const item of items) if (protectedIds.has(item.parentSessionId) && !protectedIds.has(item.sessionId)) { protectedIds.add(item.sessionId); changed = true }
      }
      if (protectedIds.has(sessionId)) throw productFailure(ELECKOI_FAILURE_CODES.securityDenied, '角色对话请从消息列表删除。', { what: '角色对话', guard: '角色对话归属' })
      await readSessionInspection(ctx, sessionId)
      await ctx.eleckoiSessionEditor.deleteSession(sessionId)
    },
    async messages(sessionId) {
      const { inspection } = await readState(sessionId)
      return inspection.events.flatMap((event, index) => {
        if (event.surfaceOp !== 'append') return []
        if (event.type !== 'assistant/message' && !(event.type === 'user/message' && event.data.source?.kind === 'user')) return []
        const text = sessionMessageText(event)
        if (!text.trim()) return []
        return [{ eventSeq: event.seq, role: event.type === 'user/message' ? 'user' : 'assistant', text, turn: sessionMessageTurn(inspection.events, index) }]
      })
    },
    async deleteMessagesFrom(sessionId, eventSeq, role) {
      const { inspection, state } = await readState(sessionId)
      requireSessionMessage(inspection, eventSeq, role)
      if (ctx.agents.get(sessionId)?.status === 'running') throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '请先停止生成再删除消息。', { what: '停止生成' })
      await ctx.eleckoiSessionEditor.transaction(sessionId, async () => {
        await ctx.eleckoiSessionEditor.deleteMessagesFrom(sessionId, eventSeq, role)
        await reopenAfterMessageEdit(sessionId, inspection, state)
      })
    },
    async editUserMessage(sessionId, eventSeq, content) {
      const { inspection, state } = await readState(sessionId)
      requireSessionMessage(inspection, eventSeq, 'user')
      if (ctx.agents.get(sessionId)?.status === 'running') throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '请先停止生成再修改消息。', { what: '停止生成' })
      await ctx.eleckoiSessionEditor.transaction(sessionId, async () => {
        await ctx.eleckoiSessionEditor.editMessage(sessionId, eventSeq, 'user', content)
        await reopenAfterMessageEdit(sessionId, inspection, state)
      })
    },
    async regenerate(sessionId) {
      const { inspection, state } = await readState(sessionId)
      const input = inspection.events.findLast(event => event.type === 'user/message' && event.surfaceOp === 'append' && event.data.source?.kind === 'user')
      if (!input) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '没有可以重新生成的用户输入。', { what: '可重新生成的用户输入' })
      if (ctx.agents.get(sessionId)?.status === 'running') throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '请先停止生成再重新生成。', { what: '停止生成' })
      const target = requireSessionMessage(inspection, input.seq, 'user')
      const turn = sessionMessageTurn(inspection.events, target.index)
      const current = await ctx.sessionController.resolveAgent(sessionId)
      if ('error' in current) throw current.error
      await currentRequestSnapshot(ctx, current.agent.model.current(), current.agent.session)
      await ctx.eleckoiSessionEditor.transaction(sessionId, async () => {
        const changed = await ctx.eleckoiSessionEditor.rewind(sessionId, turn, input.seq, false)
        if (changed === undefined) throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '当前消息不能安全重新生成。', { what: '换一条可以安全重新生成的消息' })
        await reopenAfterMessageEdit(sessionId, inspection, state)
        const resolved = await ctx.sessionController.resolveAgent(sessionId)
        if ('error' in resolved) throw resolved.error
        resolved.agent.followup(input.data)
      })
    },
    async selectCharacter(sessionId, characterId) {
      requireCharacter(characterId)
      const opened = await service.open(sessionId)
      const agent = ctx.agents.get(sessionId)
      if (!agent || agent.status !== 'idle') throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '正在生成，请先停止或等待完成后再选择角色。', { what: '停止生成或等待生成完成' })
      const state = { presetId: opened.presetId, characterId }
      agent.session.append(CREATOR_STUDIO_EVENT, state, { ignorable: true })
      return { sessionId, ...state }
    }
  }
  ctx.provide('eleckoiCreatorStudioRuntime', service)
  return async () => {
    stopPreparation()
    await queue
    await registration?.dispose()
  }
}
