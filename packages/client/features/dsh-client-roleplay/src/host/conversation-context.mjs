import { rememberDispatchedSettingResults, renderModelRequestEjs } from './request-ejs.mjs'
import { createMessage, createSystemMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import { transformAiReplyPrompt, transformReasoningPrompt } from '@eleckoi/dsh-product-data'
import { createHash } from 'node:crypto'
import { readSessionSnapshot } from './session-snapshot.mjs'
import { requiredSettingCache } from './required-setting-cache.mjs'
import { INPUT_CONTINUATIONS_PROJECTION } from './input-continuations-projection.mjs'
import { isDelegatedRoleplayReply, productFailure, ELECKOI_FAILURE_CODES } from '@eleckoi/dsh-product-api'
import { recordRuntimePluginFailure } from './runtime-plugin-failure.mjs'
import { assertToolPairing } from './model-request-transforms.mjs'
import { prepareSettingTemplates, preparedSettingBody } from './setting-library-tools.mjs'
import { selectContextSettings } from './setting-selection-transforms.mjs'
import { DELEGATED_REPLY_NOTICE, ROLEPLAY_REPLY_TOOL, delegatedReplyNoticeText, roleplayReplyEnabled } from './roleplay-reply-tool.mjs'

export const name = 'eleckoi-conversation-context'
export const projectionPlugin = 'eleckoi-request-projection'

const roleplayReplyInstructions = [
  `Start each turn by checking <roleplay_output_protocol>. Before planning any character dialogue, actions, or narration, decide in your reasoning whether your next step should be to call ${ROLEPLAY_REPLY_TOOL}. After receiving setting library or variable lookup results, you must revisit that decision before proceeding.`,
  `Important: When calling ${ROLEPLAY_REPLY_TOOL}, output speaker_1 first and finish writing the full speaker name before starting content_1. For each additional speaker, repeat this order with speaker_2, then content_2, and so on.`,
  `Prohibited reasoning: "No settings, no variables, so I'll just roleplay directly." If you did not call subagent this turn, you must call ${ROLEPLAY_REPLY_TOOL} to submit the roleplay reply even if the lookups returned nothing. Never put any character reply content directly in a regular assistant message.`,
  'You may skip the call only if a subagent has already submitted the roleplay reply and that reply is visible in the chat.'
].join('\n')

/** The root assembles roleplay context. Both root and child use the same request exit. */
export function installConversationContext(agent, snapshotRoot, previews, runtimeContexts = agent.ctx.eleckoiRuntimeContexts, readHistory) {
  const { ctx: agentCtx, id: sourceSessionId, session } = agent
  const child = session.header?.origin === 'subagent'
  let historyTurn, historyReplies
  const read = () => {
    const snapshot = readSessionSnapshot(snapshotRoot, sourceSessionId)
    const conversationContext = runtimeContexts.get(sourceSessionId).conversationContext
    return { ...snapshot, conversationContext }
  }
  const placedSettings = async (context, signal) => {
    const turn = runtimeContexts.get(sourceSessionId)
    const preparedTemplates = await prepareSettingTemplates(agentCtx, turn, signal)
    const settingLibrary = await selectContextSettings(agentCtx, turn, context.settingLibrary, signal)
    return !preparedTemplates && settingLibrary === context.settingLibrary
      ? context : { ...context, settingLibrary, preparedTemplates }
  }
  // Contribute before the official loop records system/message, so trajectory
  // and dispatch share the same prompt and changes use native prompt versioning.
  const disposeInstructions = child ? undefined : agentCtx.on('system-prompt/assemble', async (_assembly, context, next) => {
    if (context.agent?.id !== sourceSessionId) return next()
    const snapshot = read()
    const conversationContext = await placedSettings(snapshot.conversationContext, context.signal)
    const assembly = await next()
    const illustration = agentCtx.get('eleckoiAutoIllustration')?.instructions(snapshot) ?? ''
    const instructions = roleplaySessionInstructions({ ...snapshot, conversationContext }, illustration)
    return {
      ...assembly,
      sections: instructions ? [{ name: 'eleckoi:session-instructions', text: instructions, interpolate: false }, ...assembly.sections] : assembly.sections
    }
  })
  // RETIRE WHEN: DSH can price the final projected request and rebuild it after
  // native compaction. Move projection and preview to that hook and remove the
  // pressure patch hunks after the automatic and manual regressions pass there.
  async function rootRequest(options, executionStep) {
    const snapshot = read()
    const prepared = placedSettings(snapshot.conversationContext, options.signal)
    const needsReplyHistory = snapshot.conversationContext.replyPromptRules?.length
    if (needsReplyHistory && readHistory && historyTurn !== executionStep.turn) {
      historyTurn = executionStep.turn
      historyReplies = readHistory(session.id, options.signal)
    }
    const [conversationContext, replies] = await Promise.all([prepared, needsReplyHistory ? historyReplies : undefined])
    const projection = requestProjectionSnapshot(conversationContext)
    const currentUser = options.messages.findLast(isDirectUserMessage)
    const prompt = conversationContext.currentPromptText
    const transform = {
      replies,
      currentPromptText: currentUser && typeof prompt === 'string' && prompt !== messageText(currentUser) ? prompt : null
    }
    const messages = projectRequestInput(options.messages, projection, transform)
    const inputState = agentCtx.sessionProjections.stateOf(session, INPUT_CONTINUATIONS_PROJECTION)
    if (!inputState) throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, '实际模型请求缺少正式用户输入投影。', { what: '实际模型请求的用户输入' })
    // The current turn can outlive its user message in the visible context.
    const retainedInput = inputState.links?.find(link => link.turn === executionStep.turn)
    const inputId = retainedInput?.inputMessageId
      ?? inputState.inputs.findLast(input => input.turn === executionStep.turn)?.messageId
      ?? currentUser?.id
    const inputIndex = inputId === undefined ? -1 : inputState.inputs.findIndex(input => input.messageId === inputId)
    if (inputId !== undefined && inputIndex < 0) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '实际模型请求的用户输入不在 Session 投影中。', { what: '这次请求的用户输入' })
    const step = { ...executionStep, round: inputIndex < 0 ? null : inputIndex + 1,
      ...(inputIndex >= 0 ? { inputMessageId: inputState.inputs[inputIndex].messageId } : {}) }
    return { messages, plan: projection.plan, step, settingLibrary: conversationContext.settingLibrary }
  }
  agent.projectModelRequest = async (options, executionStep) => {
    options.signal?.throwIfAborted()
    const runtime = runtimeContexts.get(sourceSessionId)
    const prepared = child
      ? { messages: options.messages, plan: [], step: { ...executionStep, round: null } }
      : await rootRequest(options, executionStep)
    const { plan, step } = prepared
    const messages = await finalizeConversationRequest(agentCtx, session, runtime, options, prepared, {
      ...executionStep, isSubagent: child, readVariables: () => runtimeContexts.readVariables(sourceSessionId)
    })
    return { messages, onDispatch: request => {
      rememberDispatchedSettingResults(session, options.messages, request.messages)
      previews?.capture(session, request, plan, step)
    } }
  }
  return () => { agent.projectModelRequest = undefined; disposeInstructions?.() }
}

export async function finalizeConversationRequest(host, session, runtime, options, prepared, { turn, step, isSubagent, readVariables }) {
  const { conversationId } = runtime
  let { messages } = prepared
  const scripts = host.get?.('eleckoiAuthorScriptsApi')
  if (scripts?.hasPromptTransforms(conversationId)) {
    try {
      messages = await transformAuthorPrompt(messages, options, json => scripts.transformPrompt(conversationId, json, options.signal))
    } catch (error) {
      options.signal?.throwIfAborted()
      recordRuntimePluginFailure(host, name, 'transform_author_prompt', error)
    }
  }
  const transforms = host.get?.('eleckoiModelRequestTransforms')
  if (transforms) {
    messages = await transforms.apply(messages, {
      conversationId, sessionId: session.id, isSubagent, turn, step,
      provider: options.provider, model: options.model, signal: options.signal
    })
  }
  const settingMessages = new Map(prepared.plan.filter(entry => entry.contentMode === 'ejs')
    .map(entry => [projectionMessageId(entry), { id: entry.id, title: entry.traceTitle }]))
  return renderModelRequestEjs(messages, options.messages, {
    host, conversationId, session, signal: options.signal, settingMessages,
    assembledMessages: prepared.messages, history: runtime.settings?.history, readVariables,
    readPreparedTemplates: () => prepareSettingTemplates(host, runtime, options.signal),
    readLibrary: () => runtime.settings?.library
      ? selectContextSettings(host, runtime, runtime.settings.library, options.signal)
      : prepared.settingLibrary
  })
}

const promptRoles = new Set(['system', 'developer', 'user', 'assistant', 'tool'])

/** Project the complete request without giving scripts the adapter's private replay state. */
async function transformAuthorPrompt(messages, model, transform) {
  const drafts = messages.map(message => {
    if (message.source?.replayState === undefined) return message
    const { replayState, ...source } = message.source
    return { ...message, source }
  })
  const input = JSON.stringify(drafts)
  const output = await transform(input)
  if (output === undefined || output === input) return messages
  const invalid = () => productFailure(ELECKOI_FAILURE_CODES.inputInvalid,
    '发送前脚本返回了无效的消息列表。', { field: 'messages' })
  let updated
  try { updated = JSON.parse(output) } catch { throw invalid() }
  if (!Array.isArray(updated)) throw invalid()

  const originalById = new Map(drafts.map((draft, index) => [draft.id, { draft, message: messages[index] }]))
  const usedIds = new Set()
  const projected = updated.map(draft => {
    if (!draft || !promptRoles.has(draft.role) || !Array.isArray(draft.content)
      || draft.content.some(block => !block || typeof block.type !== 'string'
        || (block.type === 'text' || block.type === 'reasoning') && typeof block.text !== 'string'
        || block.type === 'tool-call' && (draft.role !== 'assistant'
          || typeof block.id !== 'string' || !block.id || typeof block.name !== 'string' || !block.name
          || typeof block.arguments !== 'string'))
      || draft.id !== undefined && (typeof draft.id !== 'string' || !draft.id || usedIds.has(draft.id))
      || draft.source !== undefined && (!draft.source || typeof draft.source.kind !== 'string')
      || draft.role === 'tool' && (typeof draft.toolCallId !== 'string' || !draft.toolCallId
        || draft.isError !== undefined && typeof draft.isError !== 'boolean')) throw invalid()
    if (draft.id !== undefined) usedIds.add(draft.id)

    const original = originalById.get(draft.id)
    if (original && JSON.stringify(original.draft) === JSON.stringify(draft)) return original.message
    const { id, source: draftSource, ...message } = draft
    const source = promptMessageSource(draftSource, draft, model)
    return id === undefined ? createMessage({ ...message, source }) : freezeMessage({ ...message, id, source })
  })
  assertToolPairing(messages, projected)
  return projected
}

function promptMessageSource(draftSource, message, model) {
  const { replayState, ...source } = draftSource ?? {}
  switch (message.role) {
    case 'system': return { ...source, kind: 'system-prompt' }
    case 'tool': return { ...source, kind: 'tool', callId: message.toolCallId }
    case 'assistant': return { ...source, kind: 'model', provider: source.provider ?? model.provider, model: source.model ?? model.model }
    default: return typeof source.kind === 'string' && !['system-prompt', 'tool', 'model'].includes(source.kind) ? source : { kind: 'user' }
  }
}

const dialogueMessages = new WeakMap()

function historyReply(reply, id, text) {
  const wholeReply = id === reply.messageId && text === reply.content
  const cached = wholeReply ? dialogueMessages.get(reply) : undefined
  if (cached?.id === id && cached.content[0].text === text) return cached
  const message = freezeMessage({
    id, role: 'assistant', content: [{ type: 'text', text }],
    source: { kind: 'plugin:eleckoi-product-history' }
  })
  if (wholeReply) dialogueMessages.set(reply, message)
  return message
}

/** Collect visible dialogue at the surviving positions of its native messages. */
export function projectRoleplayDialogue(messages, replies = [], beforeTurn = Infinity, { replySources } = {}) {
  const currentInput = beforeTurn === Infinity ? messages.length : messages.findLastIndex(isDirectUserMessage)
  if (messages.some((message, index) => index < currentInput && message.source?.kind === DELEGATED_REPLY_NOTICE)) {
    messages = messages.filter((message, index) => index >= currentInput || message.source?.kind !== DELEGATED_REPLY_NOTICE)
  }
  if (!replies.length) return messages
  const presentIds = new Set(messages.map(message => message.id))
  const bodies = new Map(), processIds = new Set()
  const delegatedAt = new Map()
  let priorIds
  const dialogueReply = (reply, messageId, content) => {
    replySources?.set(messageId, reply)
    return historyReply(reply, messageId, content)
  }
  for (const reply of replies) {
    if (isDelegatedRoleplayReply(reply.event)) {
      const { anchorMessageId, messageId, content } = reply
      priorIds ??= beforeTurn === Infinity ? presentIds
        : new Set(messages.slice(0, Math.max(0, messages.findLastIndex(isDirectUserMessage))).map(message => message.id))
      if (!priorIds.has(anchorMessageId) || presentIds.has(messageId)) continue
      const anchored = delegatedAt.get(anchorMessageId) ?? []
      anchored.push(dialogueReply(reply, messageId, content))
      delegatedAt.set(anchorMessageId, anchored)
      continue
    }
    if (reply.event.data.turn >= beforeTurn) continue
    for (const id of reply.processMessageIds) processIds.add(id)
    if (reply.event.type === 'turn/end') continue
    const { bodyParts } = reply
    if (!bodyParts.length || bodyParts.every(part => presentIds.has(part.messageId))) {
      if (!presentIds.has(reply.messageId)) continue
      bodies.set(reply.messageId, dialogueReply(reply, reply.messageId, reply.content))
      continue
    }
    // DSH can cut the history between native text messages of the same turn.
    // Keep each slice's own text. A user edit replaces its whole speaker block.
    const presentBlocks = []
    let anchorId
    for (const block of reply.blocks) {
      const original = bodyParts.filter(part => part.blockId === block.id)
      const last = original.at(-1)
      const edited = block.text !== original.map(part => part.text).join('\n\n')
      const present = edited ? (presentIds.has(last.messageId) ? [last] : [])
        : original.filter(part => presentIds.has(part.messageId))
      if (!present.length) continue
      anchorId = present.at(-1).messageId
      presentBlocks.push({ ...block, text: edited ? block.text : present.map(part => part.text).join('\n\n') })
    }
    if (anchorId) {
      const content = presentBlocks.map(block => `${block.speakerName}：${block.text}`).join('\n\n')
      bodies.set(anchorId, dialogueReply(reply, anchorId, content))
    }
  }
  if (!processIds.size && !delegatedAt.size) return messages
  return messages.flatMap(message => {
    const delegated = delegatedAt.get(message.id) ?? []
    const reply = bodies.get(message.id)
    if (reply !== undefined) return [reply, ...delegated]
    return processIds.has(message.id) ? delegated : [message, ...delegated]
  })
}

/** Assemble the actual request from the official surface and this turn's active settings. */
export function projectRequestInput(surface, snapshot, transform) {
  const input = projectRoleplayReplyBodies(surface, transform.replies, {
    before: surface.findLastIndex(isDirectUserMessage),
    rules: snapshot.replyPromptRules,
    macros: snapshot.regexPromptMacros
  })
  const messages = projectRequestMessages(
    projectCurrentUserPrompt(prependOpeningHistory(input, snapshot), transform), snapshot.plan
  )
  return projectRequestReasoning(prependRequestInstructions(messages, transform.instructions), snapshot.reasoningPromptRules, snapshot.regexPromptMacros)
}

/** Rewrite body fields at their original positions in this request. */
function projectRoleplayReplyBodies(messages, replies = [], { before, rules = [], macros }) {
  if (before < 0 || !rules.length) return messages
  const prior = messages.slice(0, before)
  const byId = new Map(prior.map(message => [message.id, message]))
  const replySources = new Map(), edits = new Map(), matchedNotices = new Set()
  const history = previousTurnDialogue(projectRoleplayDialogue(prior, replies, Infinity, { replySources }))
  function addEdit(id, edit) {
    if (!edits.has(id)) edits.set(id, [])
    edits.get(id).push(edit)
  }
  for (const [index, message] of history.entries()) {
    if (message.role !== 'assistant') continue
    const rewrite = text => transformAiReplyPrompt(text, rules, macros, history.length - index)
    const reply = replySources.get(message.id)
    if (reply && isDelegatedRoleplayReply(reply.event)) {
      const anchor = prior.findIndex(item => item.id === reply.anchorMessageId)
      const notice = delegatedReplyNoticeText(reply.blocks)
      const original = prior.find((item, position) => position > anchor && !matchedNotices.has(item.id)
        && item.source.kind === DELEGATED_REPLY_NOTICE && messageText(item) === notice)
      if (original) {
        matchedNotices.add(original.id)
        const text = delegatedReplyNoticeText(reply.blocks.map(block => ({ ...block, text: rewrite(block.text) })))
        if (text !== notice) addEdit(original.id, { text })
      }
      continue
    }
    if (reply?.bodyParts.length) {
      const groups = Map.groupBy(reply.bodyParts.filter(part => byId.has(part.messageId)), part => part.blockId)
      for (const parts of groups.values()) {
        const source = parts.map(part => part.text).join('\n\n')
        const text = rewrite(source)
        if (text === source) continue
        // Keep the original field boundaries unless a rule matched across adjacent parts.
        const individual = parts.length === 1 ? [text] : parts.map(part => rewrite(part.text))
        const canKeepFields = individual.join('\n\n') === text
        for (const [index, part] of parts.entries()) {
          const replacement = canKeepFields ? individual[index] : index === 0 ? text : ''
          if (replacement !== part.text) addEdit(part.messageId, { ...part, text: replacement })
        }
      }
      continue
    }
    const original = byId.get(message.id)
    if (original) {
      const source = messageText(message)
      const text = rewrite(source)
      if (text !== source) addEdit(original.id, { text })
    }
  }
  return edits.size ? messages.map(message => edits.has(message.id) ? rewriteReplyMessage(message, edits.get(message.id)) : message) : messages
}

function rewriteReplyMessage(message, edits) {
  const spans = edits.filter(edit => 'start' in edit).sort((left, right) => right.start - left.start)
  const fields = Map.groupBy(edits.filter(edit => 'callId' in edit), edit => edit.callId)
  const whole = edits.find(edit => !('start' in edit) && !('callId' in edit))
  let offset = 0, first = true
  const content = message.content.map(block => {
    if (block.type === 'tool-call' && block.name === ROLEPLAY_REPLY_TOOL && fields.has(block.id)) {
      const args = JSON.parse(block.arguments)
      for (const { field, text } of fields.get(block.id)) args[field] = text
      return { ...block, arguments: JSON.stringify(args) }
    }
    if (block.type !== 'text') return block
    const end = offset + block.text.length
    let text = block.text
    if (whole) {
      text = first ? whole.text : ''
      first = false
    } else for (const edit of spans) {
      if (edit.start >= end || edit.end <= offset) continue
      text = text.slice(0, Math.max(0, edit.start - offset)) + (edit.start >= offset ? edit.text : '')
        + text.slice(Math.min(end, edit.end) - offset)
    }
    offset = end
    return text === block.text ? block : { ...block, text }
  })
  return freezeMessage({ ...message, content })
}

/** Apply prompt rules to the active turn without mutating Session blocks or opaque adapter replay data. */
export function projectRequestReasoning(messages, rules = [], macros) {
  if (!rules.length) return messages
  const currentUserIndex = messages.findLastIndex(isDirectUserMessage)
  if (currentUserIndex < 0) return messages
  return messages.map((message, index) => {
    if (index <= currentUserIndex || message.role !== 'assistant') return message
    let changed = false
    const content = message.content.map(block => {
      if (block.type !== 'reasoning') return block
      const text = transformReasoningPrompt(block.text, rules, macros)
      if (text === block.text) return block
      if (message.source.replayState !== undefined) {
        throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '推理文本携带模型回放数据，不能用提示词正则修改；请将该规则改为仅修改显示内容。', { what: '把这条规则改成只修改显示内容' })
      }
      changed = true
      return { ...block, text }
    })
    return changed ? freezeMessage({ ...message, content }) : message
  })
}

/** Add preset positions and instructions without replacing or filtering native Session history. */
export function extendNativeRequestInput(surface, plan = [], instructions) {
  const messages = []
  const firstDialogue = surface.findIndex(message => message.role !== 'system')
  const prefixIndex = firstDialogue < 0 ? surface.length : firstDialogue
  const currentUserIndex = surface.findLastIndex(isDirectUserMessage)
  for (let index = 0; index <= surface.length; index++) {
    if (index === prefixIndex) messages.push(...messagesForAnchor(plan, 'insert_point_1'), ...messagesForAnchor(plan, 'insert_point_2'))
    if (index === currentUserIndex) messages.push(...messagesForAnchor(plan, 'insert_point_3'))
    if (index === surface.length) {
      if (currentUserIndex < 0) messages.push(...messagesForAnchor(plan, 'insert_point_3'), ...messagesForAnchor(plan, 'insert_point_4'))
      messages.push(...messagesForAnchor(plan, 'insert_point_5'))
    } else {
      messages.push(surface[index])
      if (index === currentUserIndex) messages.push(...messagesForAnchor(plan, 'insert_point_4'))
    }
  }
  return prependRequestInstructions(messages, instructions)
}

function prependRequestInstructions(messages, instructions) {
  if (instructions) {
      const systemIndex = messages.findIndex((message) => message?.role === 'system')
      if (systemIndex >= 0) {
        const system = messages[systemIndex]
        messages[systemIndex] = freezeMessage({
          ...system,
          content: [{ type: 'text', text: `${instructions}\n\n` }, ...system.content]
        })
      } else {
        const id = `eleckoi-system-${createHash('sha256').update(instructions).digest('hex')}`
        messages.unshift(freezeMessage({ ...createSystemMessage(instructions, name), id }))
      }
  }
  return messages
}

export function standingSettingInstructions(context) {
  return settingInjections(context)
    .filter((entry) => entry.anchor === 'instructions' && entry.contentMode !== 'ejs')
    .map((entry) => entry.content)
    .join('\n\n')
}

function roleplaySessionInstructions(snapshot, imageInstructions) {
  const output = roleplayReplyEnabled(snapshot)
    ? [roleplayReplyInstructions, imageInstructions]
    : ['当前预设已关闭角色扮演正文。完成本轮所需的其他工具操作即可。']
  return [snapshot.model?.systemPrompt, standingSettingInstructions(snapshot.conversationContext), ...output]
    .filter((value) => typeof value === 'string' && value.trim())
    .join('\n\n')
}

/** Describe the active position graph for request assembly and the in-memory preview. */
export function requestProjectionPlan(context) {
  return settingInjections(context)
    .filter((entry) => entry.anchor !== 'instructions' || entry.contentMode === 'ejs')
    .map((entry) => ({
      id: entry.id,
      anchor: entry.anchor,
      role: entry.role,
      content: entry.content,
      ...(entry.contentMode === 'ejs' ? { contentMode: entry.contentMode } : {}),
      placementRank: entry.placementRank,
      positionOrder: entry.positionOrder,
      order: entry.order,
      traceTitle: entry.traceTitle,
      traceSource: entry.traceSource
    }))
}

/** Prepare the active settings and opening prefix without persisting a request copy. */
export function requestProjectionSnapshot(context) {
  return {
    plan: requestProjectionPlan(context),
    replyPromptRules: Array.isArray(context?.replyPromptRules) ? context.replyPromptRules : [],
    reasoningPromptRules: Array.isArray(context?.reasoningPromptRules) ? context.reasoningPromptRules : [],
    regexPromptMacros: context?.regexPromptMacros,
    history: (Array.isArray(context?.history) ? context.history : [])
      .map(item => ({ role: item?.role, content: item?.promptContent ?? item?.content }))
      .filter(isProductHistoryEntry)
  }
}

/**
 * Rebuild the exact provider-facing message order for one model request.
 * Every tool continuation is assembled against the latest real user input
 * and the tool flow accumulated after it. Retired projection envelopes are
 * excluded when resuming existing Sessions.
 */
export function projectRequestMessages(messages, plan = []) {
  const visible = messages.filter((message) => !isProjectionEnvelope(message))
  if (!plan) return visible
  const system = [...messagesForAnchor(plan, 'instructions'), ...visible.filter((message) => message?.role === 'system')]
  const dialogue = visible.filter((message) => message?.role !== 'system')
  const latestUserIndex = dialogue.findLastIndex(isDirectUserMessage)
  if (latestUserIndex < 0) {
    return [
      ...system,
      ...messagesForAnchor(plan, 'insert_point_1'),
      ...messagesForAnchor(plan, 'insert_point_2'),
      ...dialogue,
      ...messagesForAnchor(plan, 'insert_point_3'),
      ...messagesForAnchor(plan, 'insert_point_4'),
      ...messagesForAnchor(plan, 'insert_point_5')
    ]
  }
  return [
    ...system,
    ...messagesForAnchor(plan, 'insert_point_1'),
    ...messagesForAnchor(plan, 'insert_point_2'),
    ...dialogue.slice(0, latestUserIndex),
    ...messagesForAnchor(plan, 'insert_point_3'),
    dialogue[latestUserIndex],
    ...messagesForAnchor(plan, 'insert_point_4'),
    ...dialogue.slice(latestUserIndex + 1),
    ...messagesForAnchor(plan, 'insert_point_5')
  ]
}

// RETIRE WHEN: supported upgrade, restore and import logs no longer contain
// eleckoi-request-projection messages. Remove this predicate and its filtering
// calls in context and request preparation with legacy-only tests; retain current projection.
export function isProjectionEnvelope(message) {
  return message?.role === 'user'
    && message?.source?.kind === `plugin:${projectionPlugin}`
}

export function requestContextItems(messages, plan = []) {
  const projectionByMessageId = new Map(plan.map((entry) => [
    `${projectionPlugin}:${entry.id}`,
    entry
  ]))
  const latestUserIndex = messages.findLastIndex(isDirectUserMessage)
  return messages.map((message, index) => {
    const projection = projectionByMessageId.get(String(message?.id ?? ''))
    const role = message?.role === 'system' || message?.role === 'assistant' ? message.role : 'user'
    if (projection) {
      return {
        order: index + 1,
        messageId: String(message?.id ?? ''),
        role,
        kind: 'prompt',
        title: projection.traceTitle || '设定提示词',
        source: projection.traceSource || positionLabel(projection.anchor),
        anchor: projection.anchor,
        content: readableMessageContent(message)
      }
    }
    const source = message?.source && typeof message.source === 'object' ? message.source : {}
    const kind = requestContextKind(message, source)
    const directUser = source.kind === 'user'
    return {
      order: index + 1,
      messageId: String(message?.id ?? ''),
      role,
      kind,
      title: requestContextTitle(message, source, directUser && index === latestUserIndex),
      source: requestContextSource(source, directUser && index === latestUserIndex),
      anchor: '',
      content: readableMessageContent(message)
    }
  }).filter((item) => item.content)
}

function requestContextKind(message, source) {
  if (message?.role === 'system') return 'system'
  if (source.kind === 'tool' || message?.content?.some((block) => block?.type === 'tool-result')) return 'tool'
  if (source.kind === 'plugin:eleckoi-product-history') return 'history'
  if (source.kind === 'user') return 'user'
  if (message?.role === 'assistant') return 'assistant'
  return 'context'
}

function requestContextTitle(message, source, latestUser) {
  if (message?.role === 'system') return '系统提示词'
  if (source.kind === 'tool' || message?.content?.some((block) => block?.type === 'tool-result')) return '工具结果'
  if (message?.content?.some((block) => block?.type === 'tool-call')) return '助手工具调用'
  if (source.kind === 'user') return latestUser ? '用户最新输入' : '用户消息'
  if (source.kind === 'plugin:eleckoi-product-history') return message?.role === 'assistant' ? '历史助手消息' : '历史用户消息'
  if (source.kind === 'model' || message?.role === 'assistant') return '助手消息'
  return source.sections?.[0]?.name || '上下文'
}

function requestContextSource(source, latestUser) {
  if (source.kind === 'user') return latestUser ? '本轮输入' : '聊天记录'
  if (source.kind === 'tool') return source.callId ? `工具结果 · ${source.callId}` : '工具结果'
  if (source.kind === 'plugin:eleckoi-product-history') return '聊天记录'
  if (source.kind === 'model') return [source.provider, source.model].filter(Boolean).join(' · ') || '模型'
  if (source.kind?.startsWith('plugin:')) return source.kind.slice('plugin:'.length)
  return source.kind || ''
}

function readableMessageContent(message) {
  return Array.isArray(message?.content)
    ? message.content.map(readableBlock).filter(Boolean).join('\n\n')
    : ''
}

function readableBlock(block) {
  if (!block || typeof block !== 'object') return ''
  if (block.type === 'text') return String(block.text ?? '')
  if (block.type === 'reasoning') return `思考\n${String(block.text ?? '')}`
  if (block.type === 'image') {
    const attachment = block.attachment && typeof block.attachment === 'object' ? block.attachment : {}
    return `[图片] ${attachment.name || attachment.id || attachment.mediaType || '图片附件'}`
  }
  if (block.type === 'file') {
    const attachment = block.attachment && typeof block.attachment === 'object' ? block.attachment : {}
    return `[文件] ${attachment.name || attachment.id || '文件附件'}`
  }
  if (block.type === 'tool-call') {
    return `调用工具 ${String(block.name || '')}\n${prettyJsonText(block.arguments)}`.trim()
  }
  if (block.type === 'tool-result') {
    const result = Array.isArray(block.content) ? block.content.map(readableBlock).filter(Boolean).join('\n\n') : ''
    return `${block.isError ? '工具返回错误' : '工具返回结果'}${result ? `\n${result}` : ''}`
  }
  try {
    return JSON.stringify(block, null, 2)
  } catch {
    return String(block.type || '')
  }
}

function prettyJsonText(value) {
  if (typeof value !== 'string') return String(value ?? '')
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

function isDirectUserMessage(message) {
  return message?.role === 'user' && message?.source?.kind === 'user'
}

function messagesForAnchor(plan, anchor) {
  return plan
    .filter((entry) => entry.anchor === anchor)
    .map(projectionMessage)
}

function projectionMessage(entry) {
  return freezeMessage({
    id: projectionMessageId(entry),
    role: entry.role,
    content: [{ type: 'text', text: entry.content }],
    source: entry.role === 'assistant'
      ? { kind: 'model', provider: 'eleckoi', model: 'prompt-projection' }
      : {
          kind: `plugin:${name}`,
          form: 'snapshot',
          sections: [{ name: entry.traceTitle || entry.id || name, text: entry.content }]
        }
  })
}

function projectionMessageId(entry) { return `${projectionPlugin}:${entry.id}` }

/** The card opening lives outside the DSH log. Everything after it comes from DSH. */
export function prependOpeningHistory(messages, context) {
  const prefix = (context?.history ?? []).map(productHistoryMessage).filter(Boolean)
  if (!prefix.length) return messages
  const index = messages.findIndex(message => message.role !== 'system')
  if (index < 0) return [...messages, ...prefix]
  return [...messages.slice(0, index), ...prefix, ...messages.slice(index)]
}

/** Visible dialogue, excluding only the exact input retained by an explicit regeneration. */
export function visibleDialogueHistory(messages, retainedInputMessageId) {
  const list = Array.isArray(messages) ? messages : []
  if (retainedInputMessageId !== undefined && !list.some(message => message.id === retainedInputMessageId && isDirectUserMessage(message))) {
    throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '重新生成保留的用户输入不在当前 Session 中。', { what: '重新生成保留的用户输入' })
  }
  return previousTurnDialogue(list.filter(message => message.id !== retainedInputMessageId))
    .map(message => ({ role: message.role, content: messageText(message) }))
}

function previousTurnDialogue(messages) {
  const history = []
  let finalReply
  const flush = () => {
    if (finalReply) history.push(finalReply)
    finalReply = undefined
  }
  for (const message of messages) {
    if (isDirectUserMessage(message) || isCompactionCheckpoint(message)
      || (message?.role === 'assistant' && message.source?.kind === 'plugin:eleckoi-product-history')) {
      flush()
      history.push(message)
    } else if (message?.role === 'assistant'
      && message?.source?.kind !== 'tool'
      && !message.content?.some(block => block?.type === 'tool-call' || block?.type === 'tool-result')) {
      const content = normalizedDialogueText(messageText(message), 'assistant')
      if (content) finalReply = freezeMessage({
        id: message.id,
        role: 'assistant',
        content: [{ type: 'text', text: content }],
        source: { kind: 'plugin:eleckoi-product-history' }
      })
    }
  }
  flush()
  return history
}

function isProductHistoryEntry(value) {
  return value && typeof value === 'object'
    && (value.role === 'user' || value.role === 'assistant')
    && typeof value.content === 'string'
    && value.content.trim().length > 0
}

/** Apply prompt transformations to the provider request while keeping the DSH user event unchanged. */
export function projectCurrentUserPrompt(messages, context) {
  const prompt = context?.currentPromptText
  if (typeof prompt !== 'string') return messages
  const index = messages.findLastIndex(isDirectUserMessage)
  if (index < 0) return messages
  const message = messages[index]
  const content = []
  let inserted = false
  for (const part of message.content ?? []) {
    if (part?.type !== 'text') {
      content.push(part)
    } else if (!inserted) {
      content.push({ type: 'text', text: prompt })
      inserted = true
    }
  }
  if (!inserted) content.unshift({ type: 'text', text: prompt })
  return messages.map((item, position) => position === index
    ? freezeMessage({ ...message, content })
    : item)
}

function productHistoryMessage(item, index) {
  if (!item || (item.role !== 'user' && item.role !== 'assistant')) return null
  const value = String(item.content ?? '')
  if (!value.trim()) return null
  return freezeMessage({
    id: `eleckoi-product-history-${index}`,
    role: item.role,
    content: [{ type: 'text', text: value }],
    source: { kind: 'plugin:eleckoi-product-history' }
  })
}

function isCompactionCheckpoint(message) {
  return message?.role === 'user' && messageText(message).includes('<compacted-summary>')
}

function messageText(message) {
  return Array.isArray(message?.content)
    ? message.content.filter((part) => part?.type === 'text').map((part) => String(part.text ?? '')).join('\n')
    : ''
}

function normalizedDialogueText(value, role) {
  const trimmed = value.trim()
  if (role !== 'assistant') return trimmed
  const start = trimmed.indexOf('<FINAL>')
  if (start < 0) return trimmed
  const bodyStart = start + '<FINAL>'.length
  const end = trimmed.lastIndexOf('</FINAL>')
  return trimmed.slice(bodyStart, end >= bodyStart ? end : undefined).trim()
}

/** Render a diagnostic-only text view of the current projection definition. */
export function renderRuntimeContext(context) {
  return requestProjectionPlan(context)
    .map((entry) => entry.content)
    .join('\n\n')
}

export function settingInjections(context) {
  const library = context?.settingLibrary ?? {}
  const promptPositions = new Map((library.promptPositions || []).map((position) => [position.id, position]))
  const automatic = (library.entries || [])
    .filter((entry) => entry?.enabled
      && typeof entry.content === 'string'
      && entry.content.trim()
      && entry.kind !== 'opening'
      && entry.kind !== 'history_compaction'
      && entry.triggerMode === 'always' && entry.position)
    .map((entry) => {
      const custom = promptPositions.get(entry.promptPositionId)
      const anchor = custom?.anchor || entry.position || 'insert_point_1'
      const title = String(entry.title || '').trim() || '未命名设定'
      const prepared = preparedSettingBody(entry, context.preparedTemplates)
      return {
        id: String(entry.id || ''),
        anchor,
        role: anchor === 'instructions' ? 'system' : entry.insertRole === 'assistant' ? 'assistant' : 'user',
        content: prepared ? prepared.content ?? '' : entry.content,
        ...(!prepared && entry.contentMode === 'ejs' ? { contentMode: entry.contentMode } : {}),
        placementRank: custom?.side === 'before_setting_position' ? 0 : custom?.side === 'after_setting_position' ? 2 : 1,
        positionOrder: custom?.order ?? 0,
        order: Number.isInteger(entry.order) ? entry.order : 1,
        traceTitle: entry.kind === 'hidden_tool_timeline'
          ? `预设固定条目 · ${title}`
          : String(entry.id || '').startsWith('agent-preset:') ? `预设条目 · ${title}` : `设定 · ${title}`,
        traceSource: String(custom?.name || '').trim() || positionLabel(anchor)
      }
    })
    .filter(entry => entry.content.trim())
  const required = requiredSettingCache(library).map((entry, index) => ({
    id: `required-setting-${entry.reference.slice(1)}`,
    anchor: 'insert_point_1', role: 'user', content: entry.prompt,
    placementRank: 3, positionOrder: 0, order: index + 1,
    traceTitle: `Agent 必读 · ${entry.title}`, traceSource: '缓存设定区'
  }))
  return [...automatic, ...required, ...worldbookSettingInjections(context, promptPositions)]
    .sort((left, right) => anchorOrder(left.anchor) - anchorOrder(right.anchor)
      || left.placementRank - right.placementRank
      || left.positionOrder - right.positionOrder
      || left.order - right.order
      || left.id.localeCompare(right.id))
}

export function worldbookSettingInjections(context, promptPositions = new Map()) {
  const round = context?.worldbookRound
  if (!round) return []
  const entries = [...round.fragments, ...round.examples]
  if (round.authorNote?.content && round.authorNote.position !== 'none') entries.push({
    id: 'authors-note', content: round.authorNote.content, role: round.authorNote.role ?? 'system', worldbookPosition: 'at_depth'
  })
  const anchors = {
    beforeCharacterDefinition: 'insert_point_1', afterCharacterDefinition: 'insert_point_2',
    beforeExamples: 'insert_point_2', examples: 'insert_point_2', afterExamples: 'insert_point_2',
    beforeBaseInstructions: 'instructions', beforeHistory: 'insert_point_1',
    beforeLatestUserInput: 'insert_point_3', afterLatestUserInput: 'insert_point_4', afterHistory: 'insert_point_5'
  }
  return entries.filter(entry => typeof entry.content === 'string' && entry.content.trim()).map((entry, index) => {
    const native = entry.nativePlacement
    const custom = native && promptPositions.get(native.promptPositionId)
    const cache = !native && entry.worldbookPosition === 'at_depth'
    const anchor = cache ? 'insert_point_1' : native ? custom?.anchor ?? native.position : anchors[entry.anchor]
    if (!['instructions', 'insert_point_1', 'insert_point_2', 'insert_point_3', 'insert_point_4', 'insert_point_5'].includes(anchor)) {
      throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, `世界书条目 ${entry.id} 缺少明确的请求位置。`, { what: '世界书条目的请求位置' })
    }
    if (!['system', 'user', 'assistant'].includes(entry.role)) throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, `世界书条目 ${entry.id} 的消息角色无效。`, { what: '世界书条目的消息角色' })
    return {
      id: `worldbook:${entry.id}`, content: entry.content, role: entry.role, anchor,
      placementRank: cache ? 3 : custom?.side === 'before_setting_position' ? 0 : custom?.side === 'after_setting_position' ? 2 : 1,
      positionOrder: custom?.order ?? 0, order: Number.isInteger(entry.order) ? entry.order : index,
      traceTitle: `世界书 · ${entry.id}`, traceSource: cache ? '缓存设定区' : custom?.name || positionLabel(anchor)
    }
  })
}

function anchorOrder(anchor) {
  const index = [
    'instructions',
    'insert_point_1',
    'insert_point_2',
    'insert_point_3',
    'insert_point_4',
    'insert_point_5'
  ].indexOf(anchor)
  return index < 0 ? Number.MAX_SAFE_INTEGER : index
}

function positionLabel(anchor) {
  return ({
    instructions: '系统指令',
    insert_point_1: '设定插入点 1',
    insert_point_2: '设定插入点 2',
    insert_point_3: '设定插入点 3',
    insert_point_4: '设定插入点 4',
    insert_point_5: '设定插入点 5'
  })[anchor] || '设定位置'
}
