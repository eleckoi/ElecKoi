import { defineTool } from '@deepseek-ai/dsh-tools'
import { createUserMessage, isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import { transformReplyStream } from './roleplay-reply-transforms.mjs'
import { DELEGATED_ROLEPLAY_REPLY_EVENT, ELECKOI_FAILURE_CODES, productFailure, ROLEPLAY_OUTPUT_EVENT, ROLEPLAY_REPLY_SOURCE, ROLEPLAY_REPLY_TOOL, roleplayReplyPreview, roleplayReplySpeakers, submittedRoleplayBlocks } from '@eleckoi/dsh-product-api'

export { ROLEPLAY_OUTPUT_EVENT, ROLEPLAY_REPLY_SOURCE, ROLEPLAY_REPLY_TOOL, roleplayReplyPreview }
export const ROLEPLAY_REPLY_GROUP_ID = 'builtin:roleplay-reply'
export const DELEGATED_REPLY_NOTICE = 'plugin:eleckoi-delegated-roleplay-reply'

export function delegatedReplyNoticeText(blocks) {
  return '以下子代理角色正文已在对话中显示。\n'
    + blocks.map(block => '<' + block.speakerName + '>' + block.text + '</' + block.speakerName + '>').join('\n\n')
}

// The collaboration preset registers these two native delegation tools.
const preventsDirectReply = name => name === ROLEPLAY_REPLY_TOOL || name === 'subagent' || name === 'subagent_fork'

export const roleplayReplyEnabled = snapshot => !snapshot?.disabledToolGroupIds?.includes(ROLEPLAY_REPLY_GROUP_ID)

export function withRoleplayReplyProtocolReminder(definition) {
  return {
    ...definition,
    description: `接下来必须思考下一步要不要调用 ${ROLEPLAY_REPLY_TOOL} 工具，务必按 <roleplay_output_protocol> 判断本轮是否需要调用该工具，严禁绕过该工具直接输出任何有关角色的回复内容。\n\n${definition.description}`
  }
}

export function roleplayReplyResult(event) {
  if (event.type !== 'tool/result' || event.data.message.isError) return undefined
  const meta = event.data.meta
  if (meta?.source !== ROLEPLAY_REPLY_SOURCE) return undefined
  const speakers = roleplayReplySpeakers(meta)
  return speakers.length ? { ...meta, speakers } : undefined
}

/** Commit reply text carried by the original DSH tool call. */
export function installRoleplayReply(agent, isEnabled = () => true, readConversation = () => ({}), readIllustration = () => undefined, readMainSession) {
  const { ctx, session } = agent
  let unregister, advertisedCast = [], advertisedCardName, advertisedFrames, fields
  let output, turnInputs
  const refreshTool = () => {
    const { cast = [], persona, characterName } = readConversation()
    const illustration = readIllustration()
    const allowFrames = Boolean(illustration?.enabled && illustration.modelConfigId && ctx.get('eleckoiAutoIllustration'))
    const cardName = [persona?.assistant_name, characterName].find(name => typeof name === 'string' && name.trim())?.trim() ?? '未命名角色'
    if (unregister && allowFrames === advertisedFrames && cardName === advertisedCardName && cast.length === advertisedCast.length
      && cast.every(({ id, name }, index) => id === advertisedCast[index].id && name === advertisedCast[index].name)) return
    unregister?.()
    fields = replyRoster(cast, cardName)
    unregister = ctx.tools.register(defineRoleplayReply(agent, fields, allowFrames, () => output), { when: isEnabled })
    advertisedCast = cast
    advertisedCardName = cardName
    advertisedFrames = allowFrames
  }
  const startDelegated = (callId) => {
    const parent = readMainSession?.()
    if (!parent || output.delegated.has(callId)) return
    const anchorMessageId = parent.deriveMessages().at(-1)?.id
    const id = [agent.id, output.turn, output.step, callId].join(':')
    const data = { id, mainSessionId: parent.id, childSessionId: agent.id,
      childTurn: output.turn, childStep: output.step, toolCallId: callId,
      ...(anchorMessageId ? { anchorMessageId } : {}) }
    const anchor = parent.append(DELEGATED_ROLEPLAY_REPLY_EVENT, { ...data, toolFields: fields, replyFormat: 'numbered', status: 'waiting' }, { ignorable: true })
    output.delegated.set(callId, { ...data, parent, anchorSeq: anchor.seq, startedAt: anchor.time })
  }
  const settleDelegated = (callId, blocks = []) => {
    const delegated = output.delegated.get(callId)
    if (!delegated) return
    output.delegated.delete(callId)
    const { parent, ...data } = delegated
    if (readMainSession() !== parent) return
    const text = blocks.map(block => block.text).join('\n\n')
    parent.append(DELEGATED_ROLEPLAY_REPLY_EVENT, { ...data, status: text ? 'complete' : 'cancelled',
      ...(text ? { text, blocks } : {}) }, { ignorable: true })
    if (text) ctx.agents.get(parent.id)?.inject(createUserMessage({
      source: { kind: DELEGATED_REPLY_NOTICE },
      content: [{ type: 'text', text: delegatedReplyNoticeText(blocks) }]
    }))
  }
  refreshTool()
  ctx.on('agent/prepare-step', ({ agent: owner }) => {
    if (owner === agent) refreshTool()
  })
  if (!readMainSession) ctx.on('agent/pre-step', async ({ agent: owner, turn }, next) => {
    if (owner !== agent) return next()
    const decision = await next()
    if (decision.kind === 'enter') {
      // The admitted batch includes an existing player input on regeneration.
      // Durable user events alone omit that input, and older history may contain notices.
      if (turnInputs?.turn !== turn) turnInputs = { turn, player: false, settlement: false }
      for (const { source } of decision.messages) {
        if (source.kind === 'user') turnInputs.player = true
        if (source.kind === 'subagent-settled') turnInputs.settlement = true
      }
    }
    return decision
  })
  ctx.on('agent/request', ({ agent: owner, turn, step }, next) => {
    if (owner === agent) {
      if (output?.turn !== turn) {
        output = { turn, enabled: isEnabled(), delegated: new Map() }
      }
      if (output.roster !== fields) {
        output.roster = fields
        session.append(ROLEPLAY_OUTPUT_EVENT, { turn, toolFields: fields, replyFormat: 'numbered' }, { ignorable: true })
      }
      output.step = step
    }
    return next()
  })
  ctx.on('llm/stream', (options, next) => {
    const transforms = ctx.get('eleckoiRoleplayReplyTransforms')
    if (!transforms?.active || options.sessionId !== agent.id || !isAgentLoopRequest(options) || !output?.enabled) return next()
    const { turn, step } = output
    const settlementOnly = turnInputs?.turn === turn && turnInputs.settlement && !turnInputs.player
    const allowDirect = !readMainSession && !settlementOnly && !output.calledReplyOrSubagent && output.replySeq === undefined
    const runtime = ctx.get('eleckoiRuntimeContexts')?.get(agent.id)
    if (!runtime) return next()
    return transformReplyStream(next(), transforms, {
      conversationId: runtime.conversationId, sessionId: agent.id, isSubagent: !!readMainSession,
      turn, step, signal: options.signal
    }, fields, allowDirect)
  })
  if (readMainSession) ctx.on('agent/assistant-stream', ({ agent: owner, frame }) => {
    if (owner !== agent || !output?.enabled) return
    if (frame.type === 'chunk' && frame.chunk.type === 'tool-call-delta' && frame.chunk.name === ROLEPLAY_REPLY_TOOL) {
      startDelegated(frame.chunk.id)
    } else if (frame.type === 'end' && (frame.outcome.kind === 'abandoned' || frame.outcome.eventType === 'assistant/attempt')) {
      for (const callId of output.delegated.keys()) settleDelegated(callId)
    }
  })
  if (!readMainSession) ctx.on('subagent/start', (_info, owner) => {
    if (owner === agent && output) output.calledReplyOrSubagent = true
  })
  ctx.on('session/event', (owner, event) => {
    if (owner !== session || !output) return
    // A nested dispatch is logged during its parent call and has no turn field.
    if (event.type === 'tool/ptc-dispatch-start' && preventsDirectReply(event.data.name)) {
      output.calledReplyOrSubagent = true
    }
    if (event.data?.turn !== output.turn) return
    if (event.type === 'assistant/message') {
      output.latestAssistant = event
      if (event.data.message.content.some(block => block.type === 'tool-call' && preventsDirectReply(block.name))) {
        output.calledReplyOrSubagent = true
      }
    }
    if (event.type === 'tool/result') {
      const callId = event.data.message.source.callId
      const result = roleplayReplyResult(event)
      const assistant = output.latestAssistant
      const call = assistant?.data.step === event.data.step && assistant.data.message.content.find(
        block => block.type === 'tool-call' && block.id === callId && block.name === ROLEPLAY_REPLY_TOOL)
      if (!result || !call) {
        settleDelegated(callId)
        return
      }
      if (result.frames) output.framesSubmitted = true
      output.replySeq = assistant.seq
      startDelegated(callId)
      const delegated = output.delegated.get(callId)
      if (delegated) {
        const args = JSON.parse(call.arguments)
        settleDelegated(callId, submittedRoleplayBlocks(result.speakers, delegated.id, field => args[field]))
      }
    }
    if (event.type === 'turn/end') {
      for (const callId of output.delegated.keys()) settleDelegated(callId)
      output = undefined
    }
  })
  ctx.on('agent/turn-stopping', ({ agent: owner, turn }) => {
    if (owner !== agent || output?.turn !== turn || !output.enabled) return
    if (output.replySeq !== undefined) {
      session.append(ROLEPLAY_OUTPUT_EVENT, { turn, replySeq: output.replySeq, toolBacked: true,
        toolFields: output.roster, replyFormat: 'numbered' }, { ignorable: true })
      return
    }
    const assistant = output.latestAssistant
    const settlementOnly = turnInputs?.turn === turn && turnInputs.settlement && !turnInputs.player
    if (readMainSession || settlementOnly || output.calledReplyOrSubagent || !assistant || assistant.data.interrupted
      || output.directReplySeq === assistant.seq
      || !assistant.data.message.content.some(block => block.type === 'text' && block.text.trim())) return
    output.directReplySeq = assistant.seq
    session.append(ROLEPLAY_OUTPUT_EVENT, { turn, replySeq: assistant.seq, directReply: true }, { ignorable: true })
  })
}

function replyRoster(cast, cardName) {
  const speakers = new Map()
  for (const { name, id } of cast) speakers.set(name, speakers.has(name) ? null : id)
  const castNames = [...speakers].filter(([, id]) => id !== null).map(([name]) => name)
  const names = castNames.length ? castNames : [cardName]
  return Object.fromEntries(names.map(name => [
    name, { speakerName: name, ...(castNames.length ? { speakerId: speakers.get(name) } : {}) },
  ]))
}

function defineRoleplayReply(agent, roster, allowFrames, readOutput) {
  const speakerNames = Object.keys(roster)
  const pairs = speakerNames.map((_, index) => ({ speaker: `speaker_${index + 1}`, content: `content_${index + 1}` }))
  const singleSpeakerExample = JSON.stringify({
    speaker_1: speakerNames.length === 1 ? speakerNames[0] : 'ELIGIBLE_SPEAKER_NAME',
    content_1: 'Your complete reply text here.',
  })
  const pairInstruction = `Important: When calling ${ROLEPLAY_REPLY_TOOL}, write the top-level JSON fields in this order: speaker_1 first, then content_1. Finish writing the full speaker name before starting the matching content field. For each additional reply, use consecutive numbers in speaking order: speaker_2, then content_2, and so on. Put the exact eligible name in speaker_N and the full reply in content_N.`
  const eligible = `Eligible speakers for this turn: ${JSON.stringify(speakerNames)}.`
  const parameters = {
    ...Object.fromEntries(pairs.flatMap(({ speaker, content }, index) => [
      [speaker, { type: 'string', description: `Eligible speaker name for reply ${index + 1}. Write this field before ${content}.` }],
      [content, { type: 'string', description: `Complete reply text for ${speaker}. Write this field immediately after ${speaker}.` }],
    ])),
    ...(allowFrames ? { frames: { type: 'array', description: '自动配图分镜，整轮一次提交。无分镜时可省略或传空数组。', items: {
      type: 'object', additionalProperties: false, properties: {
        id: { type: 'integer', required: true, description: '从 1 开始连续编号。' },
        prompt: { type: 'string', required: true },
        negative_prompt: { type: 'string', required: true },
        seed: { type: 'integer', description: '可选的图像种子。' },
        after_paragraph: { type: 'integer', description: '此分镜在正文中的备用段落位置。' },
      }
    } } } : {}),
  }
  return defineTool({
    name: ROLEPLAY_REPLY_TOOL,
    description: [
      'Submit the complete roleplay reply.',
      pairInstruction,
      eligible,
      `One-speaker example: ${singleSpeakerExample}`,
      'The reply body can be in any format. Follow the setting library and the user’s instructions. Include any required status bars, panels, or other custom sections in the reply fields. Preserve the required formatting, markers, and placement.',
      'Do not prepend a redundant "Character Name:" prefix or speaker labels from the chat history.'
    ].join(' '),
    parameters,
    output: {
      schema: { type: 'object', additionalProperties: true },
      presentationMeta: (args, { speakers, frames }) => ({ source: ROLEPLAY_REPLY_SOURCE, speakers,
        preview: roleplayReplyPreview(speakers.map(speaker => args[speaker.field].trim()).join('\n\n')),
        ...(frames ? { frames } : {}) }),
      render: () => [{ type: 'text', text: '角色正文已显示。' }]
    },
    async execute(args, execution) {
      if (execution.agent !== agent || execution.parent) throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition,
        '角色回复必须从当前对话直接调用。', { what: '直接调用角色回复工具' })
      const frames = allowFrames ? args.frames : undefined
      const invalidReply = detail => productFailure(ELECKOI_FAILURE_CODES.inputInvalid,
        ['请在至少一个角色字段填写正文。', detail, `Retry with these arguments. ${pairInstruction}`,
          eligible, `One-speaker example: ${singleSpeakerExample}`].join('\n'), { field: '角色正文' })
      const unknown = Object.keys(args).find(field => !Object.hasOwn(parameters, field))
      if (unknown !== undefined) throw invalidReply(`Unexpected field ${JSON.stringify(unknown)}.`)
      const speakers = []
      for (const [index, { speaker, content }] of pairs.entries()) {
        if (!Object.hasOwn(args, speaker) && !Object.hasOwn(args, content)) continue
        if (index !== speakers.length || typeof args[speaker] !== 'string' || !Object.hasOwn(roster, args[speaker])
          || typeof args[content] !== 'string' || !args[content].trim()) {
          throw invalidReply(`Invalid reply pair ${speaker} and ${content}.`)
        }
        speakers.push({ kind: 'speech', ...roster[args[speaker]], field: content })
      }
      if (!speakers.length) throw invalidReply('Missing speaker_1 and content_1.')
      if (frames?.length) {
        if (readOutput()?.framesSubmitted || frames.some((frame, index) => frame.id !== index + 1 || !frame.prompt.trim()
          || (frame.seed !== undefined && (frame.seed < 0 || frame.seed > 4294967295))
          || (frame.after_paragraph !== undefined && frame.after_paragraph < 0))) {
          throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '本轮分镜集中提交一次，需从 1 连续编号并提供画面提示词。', { field: '分镜' })
        }
        const illustrator = agent.ctx.get('eleckoiAutoIllustration')
        if (!illustrator) throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition,
          '自动配图插件未启用。没有启用时省略 frames。', { what: '自动配图' })
        illustrator.validateReplyFrames(agent.id, frames)
      }
      execution.concludeTurn()
      return { speakers, ...(frames?.length ? { frames } : {}) }
    }
  })
}
