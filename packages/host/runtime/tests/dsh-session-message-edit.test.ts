import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { imageOffloadProjection } from '@deepseek-ai/dsh-compaction-image-offload/projection'
import { buildForkSeed, SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { compactCheckpointSource, CompactionId } from '@deepseek-ai/dsh-compaction'
import SessionStore, { type Session } from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { detachedSession } from '../../../../tests/helpers/dshSessionData.js'
// @ts-expect-error The installed browser bundle fixture does not publish declarations.
import { officialChatFixture } from '../../../../tests/helpers/officialTrajectory.js'
import { createAssistantMessage, createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { DELEGATED_ROLEPLAY_REPLY_EVENT, isDelegatedRoleplayReply, roleplayReplyMessages, ROLEPLAY_OUTPUT_EVENT, ROLEPLAY_REPLY_SOURCE } from '@eleckoi/dsh-product-api'
import { deleteDshSessionMessagesFrom, editDshSessionMessage, readDshSessionLog, rewindDshSession } from '@eleckoi/dsh-runtime'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fixture(mode: 'plain' | 'multipart' | 'mixed' | 'delegated' | 'offloaded' | 'long-numbered' = 'plain', seeded: boolean | 'after-first' = false, compacted = false) {
  const root = mkdtempSync(join(tmpdir(), 'eleckoi-message-edit-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionData)
  if (mode === 'offloaded') ctx.sessions.registerMessageProjection(imageOffloadProjection)
  let session = detachedSession(ctx, SessionId('session-edit'), undefined, undefined, undefined, ctx.sessions.messageProjections)
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  const user = createUserMessage({ content: [{ type: 'text', text: '你好' }, ...(mode === 'offloaded' ? [{
    type: 'image' as const, attachment: { attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`), mediaType: 'image/png' as const,
      bytes: 68, width: 1, height: 1 }
  }] : [])], source: { kind: 'user' } })
  const assistant = createAssistantMessage({
    content: [{ type: 'text', text: '你好，欢迎。' }], source: { provider: 'test', model: 'test' }
  })
  const userEvent = session.append('user/message', user, { surfaceOp: 'append' })
  if (mode === 'offloaded') session.append('image/offload', { targets: [{ seq: userEvent.seq, imageIndexes: [0] }] })
  const assistantEvent = session.append('assistant/message', { turn: 1, step: 1, message: assistant, stream: [] }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  function fork() {
    const events = session.snapshotEvents()
    const id = SessionId('session-branch')
    session = detachedSession(ctx, id, buildForkSeed(events, SessionSeq(events.length - 1)), { ...session.header, id, isSeeded: true },
      SessionLogOffset(events.length), ctx.sessions.messageProjections)
  }
  if (seeded === 'after-first') fork()
  session.append('turn/start', { turn: 2 })
  session.append('step/start', { turn: 2, step: 1 })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: '之后的问题' }], source: { kind: 'user' }
  }), { surfaceOp: 'append' })
  session.append('assistant/message', {
    turn: 2, step: 1,
    message: createAssistantMessage({ content: [{ type: 'text', text: '之后的回答' }], source: { provider: 'test', model: 'test' } }),
    stream: []
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 2, step: 1 })
  session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  if (mode === 'delegated') {
    const selection = { id: 'child-reply', mainSessionId: session.id, childSessionId: 'child',
      childTurn: 1, childStep: 2, speakerName: '合成角色乙', speakerId: 'actor-b' }
    const anchor = session.append(DELEGATED_ROLEPLAY_REPLY_EVENT, { ...selection, status: 'waiting' }, { ignorable: true })
    session.append(DELEGATED_ROLEPLAY_REPLY_EVENT, { ...selection, status: 'complete', anchorSeq: anchor.seq, text: '来了。' }, { ignorable: true })
  }
  const replyFormats = mode === 'long-numbered' ? Array.from({ length: 120 }, (_, index) => index % 2 ? 'numbered' : 'fields')
    : mode === 'mixed' ? ['legacy', 'fields'] : mode === 'multipart' ? ['legacy'] : []
  for (const [index, format] of replyFormats.entries()) {
    const turn = 3 + index, step = 1, name = 'eleckoi_roleplay_reply', callId = ToolCallId('speakers-' + turn)
    const speakers = [{ speakerName: '合成发言甲', speakerId: 'speaker-a' }, { speakerName: '合成发言乙', speakerId: 'speaker-b' }]
    const toolFields = Object.fromEntries(speakers.map(speaker => [speaker.speakerName, speaker]))
    const marker = format === 'legacy' ? { nativeText: true as const }
      : { toolFields, ...(format === 'numbered' ? { replyFormat: 'numbered' as const } : {}) }
    const argumentsJson = JSON.stringify(format === 'numbered'
      ? { speaker_1: '合成发言甲', content_1: '门开了。', speaker_2: '合成发言乙', content_2: '来了。' }
      : format === 'fields' ? { 合成发言甲: '门开了。', 合成发言乙: '来了。' }
        : { names: speakers.map(speaker => speaker.speakerName).reverse() })
    session.append('turn/start', { turn })
    if (mode === 'long-numbered') session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: `混合历史第 ${turn} 轮` }], source: { kind: 'user' }
    }), { surfaceOp: 'append' })
    session.append(ROLEPLAY_OUTPUT_EVENT, { turn, ...marker }, { ignorable: true })
    session.append('step/start', { turn, step })
    let reply = session.append('assistant/message', { turn, step, stream: [], message: createAssistantMessage({
      content: [{ type: 'tool-call', id: callId, name, arguments: argumentsJson }], source: { provider: 'test', model: 'test' }
    }) }, { surfaceOp: 'append' })
    session.append('tool/call', { turn, step, callId, name, arguments: argumentsJson })
    session.append('tool/result', { turn, step, message: createToolResultMessage({ callId, isError: false, content: [{ type: 'text', text: '已选定发言者' }] }),
      meta: { source: ROLEPLAY_REPLY_SOURCE,
        speakers: format === 'numbered' ? speakers.map((speaker, index) => ({ ...speaker, field: `content_${index + 1}` })) : speakers,
      } }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step })
    if (format === 'legacy') {
      session.append('step/start', { turn, step: 2 })
      reply = session.append('assistant/message', { turn, step: 2, stream: [], message: createAssistantMessage({
        content: [{ type: 'text', text: '<合成发言甲>门开了。</合成发言甲>\n<合成发言甲>灯也亮了。</合成发言甲>\n<合成发言乙>来了。</合成发言乙>' }], source: { provider: 'test', model: 'test' }
      }) }, { surfaceOp: 'append' })
      session.append('step/end', { turn, step: 2 })
    }
    session.append(ROLEPLAY_OUTPUT_EVENT, { turn, replySeq: reply.seq, toolBacked: true, ...marker }, { ignorable: true })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  if (compacted) {
    const compact = (summary: string) => {
      const shadowedSeqs = [...session.surface.nodes]
      const start = shadowedSeqs[0]!, end = shadowedSeqs.at(-1)!
      const compactionId = CompactionId(`edit-fixture-${start}`)
      const lifecycle = { compactionId, turn: null }
      const content = [{ type: 'text' as const, text: summary }]
      const opened = session.append('compaction/start', lifecycle)
      const recorded = session.append('compaction/summary', { compactionId, summary: content, shadowedRange: { start, end },
        shadowedSeqs, shadowedTokenCount: 30, provider: 'test', model: 'test' })
      session.append('user/message', createUserMessage({ content, source: compactCheckpointSource(compactionId) }),
        { surfaceOp: { op: 'replace', startSeq: start, endSeq: end }, sourceEventSeqs: [opened.seq, recorded.seq, ...shadowedSeqs] })
      session.append('compaction/end', lifecycle)
    }
    compact('已经压缩过的旧正文')
    compact('合并了旧压缩的摘要')
  }
  if (seeded === true) fork()
  const writer = await ctx.sessionPersistence.create(session.header, { inheritedEventCount: session.inheritedEventCount })
  try {
    await writer.append(session.snapshotEvents())
    await writer.flush()
  } finally { await writer.close() }
  const readSession = async () => {
    const reader = await ctx.sessionPersistence.open(session.id, 'read')
    try { return { ...(await reader.read()), header: reader.header, inheritedEventCount: reader.inheritedEventCount } }
    finally { await reader.close() }
  }
  return { ctx, root, sessionId: session.id, readSession, userEvent, assistantEvent }
}

describe('DSH message edit', { timeout: 30_000 }, () => {
  it('keeps the original fork divider through edits, deletion and repeated regeneration in the branch', async () => {
    const { ctx, root, sessionId, readSession, assistantEvent } = await fixture('plain', 'after-first')
    const before = await readSession()
    const cut = before.inheritedEventCount
    const marker = before.events[cut]
    expect(marker).toMatchObject({ type: 'session/end-seed', data: { inherited: true } })
    const input = before.events.find(event => event.type === 'user/message' && event.seq > cut)!
    const reply = before.events.find(event => event.type === 'assistant/message' && event.seq > cut)!
    const chat = officialChatFixture()
    async function checkBoundary() {
      const log = await readSession()
      expect(log.inheritedEventCount).toBe(cut)
      expect(log.events.filter(event => event.type === 'session/end-seed' && event.data.inherited)).toEqual([marker])
      const dividers = [...chat.replace(log.events).nodes.values()].filter(node => node.kind === 'inherited-history')
      expect(dividers.map(node => node.anchorSeq)).toEqual([cut])
      expect(log.events[input.seq]).toEqual(input)
      return log
    }
    for (const seq of [reply.seq, assistantEvent.seq]) {
      editDshSessionMessage(root, sessionId, seq, 'assistant', '编辑回复')
      expect((await checkBoundary()).events).toHaveLength(before.events.length)
    }
    deleteDshSessionMessagesFrom(root, sessionId, reply.seq, 'assistant')
    await checkBoundary()
    for (let attempt = 0; attempt < 2; attempt++) {
      rewindDshSession(root, sessionId, 2, input.seq, true)
      const log = await checkBoundary()
      expect(detachedSession(ctx, sessionId, log.events, log.header, log.inheritedEventCount).deriveMessages().at(-1)).toMatchObject({ content: [{ text: '之后的问题' }] })
    }
  })

  it.each([false, true])('replays an offloaded image after editing and rewinding a stored Session (seeded=%s)', async seeded => {
    const { ctx, root, sessionId, readSession, assistantEvent } = await fixture('offloaded', seeded)
    vi.stubEnv('DSH_SESSION_ROOT', root)
    cleanups.push(() => { vi.unstubAllEnvs() })
    const write = vi.fn(async (_session: Session) => {})
    const provide = vi.fn()
    const entry = pathToFileURL(createRequire(import.meta.url).resolve('@eleckoi/dsh-runtime/session-edit-plugin')).href
    const { apply: installSessionEditor }: typeof import('@eleckoi/dsh-runtime/session-edit-plugin') = await import(entry)
    installSessionEditor({
      sessions: ctx.sessions, sessionData: ctx.sessionData,
      sessionPersistence: {
        open: ctx.sessionPersistence.open.bind(ctx.sessionPersistence),
        list: async () => [...await ctx.sessionPersistence.list()],
      },
      sessionProjectionCache: { write },
      storageDomain: { get: vi.fn() },
      eleckoiSessionHandles: { withClosed: async <T>(_id: string, action: () => T | Promise<T>) => action() },
      attachments: { imageHostPath: vi.fn() },
      eleckoiProductData: { listInputImageReferences: () => [], runtimeSessionId: vi.fn() },
      workspaceRegistry: { list: () => [], unpinSession: vi.fn(), unarchiveSession: vi.fn() },
      get: () => undefined,
      logger: { error: vi.fn() },
      provide,
    })
    const editor = provide.mock.calls[0]![1] as {
      editMessage(id: string, seq: number, role: 'assistant', text: string): Promise<void>
      rewind(id: string, fromTurn: number): Promise<number | undefined>
    }
    const original = await readSession()
    const offload = original.events.find(event => event.type === 'image/offload')
    expect(offload).toBeDefined()

    await editor.editMessage(sessionId, assistantEvent.seq, 'assistant', '改过的回复')
    const edited = await readSession()
    expect(edited.events.find(event => event.type === 'image/offload')).toEqual(offload)
    expect(write.mock.lastCall?.[0].deriveMessages()[1]?.content).toEqual([{ type: 'text', text: '改过的回复' }])

    await expect(editor.rewind(sessionId, 2)).resolves.toBeGreaterThan(0)
    const rewound = await readSession()
    expect(rewound.events.find(event => event.type === 'image/offload')).toEqual(offload)
    expect(rewound.events.some(event => event.type === 'turn/start' && event.data.turn === 2)).toBe(false)
    expect(write).toHaveBeenCalledTimes(2)
    for (const [session] of write.mock.calls) {
      expect(session.deriveMessages()[0]?.content[1]).toMatchObject({ type: 'image', offloaded: true })
    }
    const reopened = detachedSession(ctx, sessionId, rewound.events, rewound.header, rewound.inheritedEventCount, ctx.sessions.messageProjections)
    expect(reopened.deriveMessages()[0]?.content[1]).toEqual(write.mock.lastCall?.[0].deriveMessages()[0]?.content[1])
  })

  it.each([0, 1])('deletes assistant reply %s and its suffix while keeping its user input and earlier answers', async answerIndex => {
    const { ctx, root, sessionId, readSession } = await fixture()
    const original = await readSession()
    const target = original.events.filter(event => event.type === 'assistant/message')[answerIndex]!
    const index = original.events.findIndex(event => event.seq === target.seq)
    deleteDshSessionMessagesFrom(root, sessionId, target.seq, 'assistant')
    const log = await readSession()
    expect(log.events.slice(0, index)).toEqual(original.events.slice(0, index))
    expect(log.events.filter(event => event.type === 'user/message')).toHaveLength(answerIndex + 1)
    expect(log.events.filter(event => event.type === 'assistant/message')).toHaveLength(answerIndex)
    const resumed = detachedSession(ctx, sessionId, log.events, log.header, log.inheritedEventCount)
    expect(resumed.deriveMessages().at(-1)?.role).toBe('user')
    expect(log.events.at(-1)).toMatchObject({ type: 'turn/end', data: { turn: answerIndex + 1, reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  })
  it('edits only the selected assistant message without changing the user input or turn count', async () => {
    const { ctx, root, sessionId, readSession, assistantEvent } = await fixture()
    editDshSessionMessage(root, sessionId, assistantEvent.seq, 'assistant', '改过的回复')
    const log = await readSession()
    expect(log.events).toHaveLength(12)
    const resumed = detachedSession(ctx, sessionId, log.events, log.header, log.inheritedEventCount)
    expect(resumed.deriveMessages().map((message) => message.content)).toEqual([
      [{ type: 'text', text: '你好' }], [{ type: 'text', text: '改过的回复' }],
      [{ type: 'text', text: '之后的问题' }], [{ type: 'text', text: '之后的回答' }]
    ])
  })

  it('edits only the selected user message', async () => {
    const { ctx, root, sessionId, readSession, userEvent } = await fixture()
    editDshSessionMessage(root, sessionId, userEvent.seq, 'user', '新的提问')
    const log = await readSession()
    const resumed = detachedSession(ctx, sessionId, log.events, log.header, log.inheritedEventCount)
    expect(resumed.deriveMessages().map((message) => message.content)).toEqual([
      [{ type: 'text', text: '新的提问' }], [{ type: 'text', text: '你好，欢迎。' }],
      [{ type: 'text', text: '之后的问题' }], [{ type: 'text', text: '之后的回答' }]
    ])
  })

  it('refuses a mismatched role or id without touching the log', async () => {
    const { root, sessionId, assistantEvent } = await fixture()
    const { path } = readDshSessionLog(root, sessionId)!
    const before = readFileSync(path, 'utf8')
    expect(() => editDshSessionMessage(root, sessionId, assistantEvent.seq, 'user', '错误内容')).toThrow()
    expect(() => editDshSessionMessage(root, sessionId, 999, 'assistant', '错误内容')).toThrow()
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it.each(['multipart', 'mixed'] as const)('saves the selected original reply in a %s log without rewriting tool results', async mode => {
    const { root, sessionId, readSession } = await fixture(mode)
    const { events: before } = await readSession()
    const oldReplies = roleplayReplyMessages(before)
    expect(oldReplies).toHaveLength(mode === 'mixed' ? 2 : 1)
    const { addressSeq, event, blocks } = oldReplies.at(-1)!
    const turn = event.data.turn
    const firstText = mode === 'multipart' ? '门还没开。\n\n' : '门开了。'
    const edits = [{ id: blocks[0]!.id, text: firstText }, { id: blocks[1]!.id, text: '我已经到屋里。' }]
    editDshSessionMessage(root, sessionId, addressSeq, 'assistant', edits)
    const { events: after } = await readSession()
    expect(roleplayReplyMessages(after).at(-1)?.content).toBe(`合成发言甲：${firstText}\n\n合成发言乙：我已经到屋里。`)
    expect(after.find(item => item.seq === event.seq)).toEqual(event)
    expect(after.filter(item => item.type === 'tool/result')).toEqual(before.filter(item => item.type === 'tool/result'))
    const original = before.findLast(item => item.type === 'assistant/message')!
    const edited = after.findLast(item => item.type === 'assistant/message')!
    expect(edited.seq).toBe(original.seq)
    expect(edited.data.message.id).toBe(original.data.message.id)
    if (mode === 'mixed') {
      const args = JSON.stringify({ 合成发言甲: '门开了。', 合成发言乙: '我已经到屋里。' })
      expect(edited.data.message.content).toEqual([{ ...original.data.message.content[0], arguments: args }])
      expect(after.findLast(item => item.type === 'tool/call')).toEqual(expect.objectContaining({
        data: { ...before.findLast(item => item.type === 'tool/call')!.data, arguments: args }
      }))
    } else {
      expect(edited.data.message.content).toEqual([{ type: 'text', text: '<合成发言甲>门还没开。\n\n</合成发言甲>\n<合成发言甲></合成发言甲>\n<合成发言乙>我已经到屋里。</合成发言乙>' }])
      expect(after.filter(item => item.type === 'tool/call')).toEqual(before.filter(item => item.type === 'tool/call'))
    }
    deleteDshSessionMessagesFrom(root, sessionId, addressSeq, 'assistant')
    const { events: deleted } = await readSession()
    expect(roleplayReplyMessages(deleted)).toEqual(oldReplies.slice(0, -1))
    expect(deleted.filter(event => !('turn' in event.data) || event.data.turn !== turn)).toEqual(
      before.filter(event => !('turn' in event.data) || event.data.turn !== turn))
    expect(deleted.some(event => event.type === 'assistant/message' && event.data.turn === turn)).toBe(false)
  })

  it('edits original fields and rewinds a long stored history with both reply formats', async () => {
    const { ctx, root, sessionId, readSession } = await fixture('long-numbered')
    const before = await readSession()
    const replies = roleplayReplyMessages(before.events)
    expect(replies).toHaveLength(120)
    const [oldReply, newReply] = [replies[0]!, replies.at(-1)!]
    const editedText = '编辑后的 "状态栏"\n路径 C:\\合成目录'
    for (const reply of [oldReply, newReply]) editDshSessionMessage(root, sessionId, reply.addressSeq, 'assistant',
      reply.blocks.map((block, index) => ({ id: block.id, text: index === 0 ? editedText : block.text })))
    const edited = await readSession()
    const editedReplies = roleplayReplyMessages(edited.events)
    const editedTurns = new Set([oldReply.event.data.turn, newReply.event.data.turn])
    const otherEvents = (events: typeof before.events) => events.filter(event => !('turn' in event.data) || !editedTurns.has(Number(event.data.turn)))
    expect(otherEvents(edited.events)).toEqual(otherEvents(before.events))
    expect(editedReplies.slice(1, -1)).toEqual(replies.slice(1, -1))
    const argsAt = (turn: number) => {
      const call = edited.events.find(event => event.type === 'tool/call' && event.data.turn === turn)
      if (call?.type !== 'tool/call') throw new Error('Missing edited tool call')
      return JSON.parse(call.data.arguments)
    }
    expect(argsAt(oldReply.event.data.turn)).toEqual({ 合成发言甲: editedText, 合成发言乙: '来了。' })
    expect(argsAt(newReply.event.data.turn)).toEqual({ speaker_1: '合成发言甲', content_1: editedText, speaker_2: '合成发言乙', content_2: '来了。' })
    expect(editedReplies[0]?.blocks[0]).toMatchObject({ speakerId: 'speaker-a', text: editedText })
    expect(editedReplies.at(-1)?.blocks[0]).toMatchObject({ speakerId: 'speaker-a', text: editedText })

    rewindDshSession(root, sessionId, newReply.event.data.turn)
    const rewound = await readSession()
    const savedBoundary = edited.events.findIndex(event => event.type === 'turn/start' && event.data.turn === newReply.event.data.turn)
    expect(rewound.events).toEqual(edited.events.slice(0, savedBoundary))
    const reopened = detachedSession(ctx, sessionId, rewound.events, rewound.header, rewound.inheritedEventCount)
    expect(roleplayReplyMessages(reopened.snapshotEvents())).toEqual(editedReplies.slice(0, -1))
  })

  it.each([false, true])('reopens the original pair after editing under nested checkpoints (seeded=%s)', async seeded => {
    const { ctx, root, sessionId, readSession } = await fixture('mixed', seeded, true)
    const before = await readSession()
    const target = roleplayReplyMessages(before.events).at(-1)!
    const projected = detachedSession(ctx, sessionId, before.events, before.header, before.inheritedEventCount).deriveMessages()
    expect(projected.map(message => message.content)).toEqual([[{ type: 'text', text: '合并了旧压缩的摘要' }]])
    const edits = target.blocks.map(block => ({ id: block.id, text: `压缩后修改的${block.speakerName}正文` }))
    editDshSessionMessage(root, sessionId, target.addressSeq, 'assistant', edits)
    const after = await readSession()
    const messages = detachedSession(ctx, sessionId, after.events, after.header, after.inheritedEventCount).deriveMessages()
    expect(messages.some(message => message.source.kind === 'compact-checkpoint')).toBe(false)
    const call = messages.filter(message => message.role === 'assistant').flatMap(message => message.content)
      .findLast(block => block.type === 'tool-call')!
    expect(call).toMatchObject({ type: 'tool-call', arguments: JSON.stringify({ 合成发言甲: edits[0]!.text, 合成发言乙: edits[1]!.text }) })
    expect(messages.at(-1)).toEqual(before.events.findLast(item => item.type === 'tool/result')!.data.message)
  })

  it('edits the delegated speaker in the main log and deletes from its displayed position', async () => {
    const { root, sessionId, readSession } = await fixture('delegated')
    const { events } = await readSession()
    const reply = events.find(isDelegatedRoleplayReply)!
    editDshSessionMessage(root, sessionId, reply.seq, 'assistant', '改过的正文。')
    expect((await readSession()).events.find(isDelegatedRoleplayReply)?.data).toMatchObject({
      speakerId: 'actor-b', text: '改过的正文。'
    })
    deleteDshSessionMessagesFrom(root, sessionId, reply.seq, 'assistant')
    expect((await readSession()).events).toEqual(events.slice(0, reply.data.anchorSeq))
  })
})
