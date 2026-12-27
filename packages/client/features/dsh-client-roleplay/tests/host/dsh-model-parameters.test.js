import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime, LlmAdapter, BlockAssembler, CONTEXT_WINDOW_EXCEEDED_CODE, createUserMessage } from '@deepseek-ai/dsh-llm'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as deepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import * as piAi from '@deepseek-ai/dsh-llm-pi-ai'
import { describe, expect, it, vi } from 'vitest'
import { materializeAgentPreset, requestSnapshot } from '../../src/host/session-runtime.mjs'
import { currentRequestSnapshot, refreshSessionModelSnapshot } from '../../src/host/model-request-snapshot.mjs'
import { writeSessionSnapshot } from '../../src/host/session-snapshot.mjs'
import { installConversationContext } from '../../src/host/conversation-context.mjs'
import { createRoleplayHistoryReader } from '../../src/host/roleplay-history.mjs'
import { inputContinuationsProjection } from '../../src/host/input-continuations-projection.mjs'
import { installRequestConfig } from '../../src/host/request-config.mjs'
import { DELEGATED_REPLY_NOTICE, installRoleplayReply, ROLEPLAY_REPLY_SOURCE, ROLEPLAY_REPLY_TOOL } from '../../src/host/roleplay-reply-tool.mjs'
import { runtimeContextsFor } from '../../../../../../tests/helpers/runtime-contexts.js'

describe('model request parameters', () => {
  it('uses the saved default selection directly without persisting another selection', async () => {
    const selected = { provider: 'synthetic-provider', model: 'synthetic-model', reasoningEffort: 'low' }
    const ctx = { agentDefaultModel: { currentSelection: () => selected, saveSelection: vi.fn() },
      llm: { resolveModelInfo: vi.fn(async () => ({ context: { contextWindow: 64000 }, defaultMaxTokens: 8000 })) } }
    expect(await currentRequestSnapshot(ctx)).toMatchObject({ provider: selected.provider, model: selected.model, reasoningEffort: 'low', contextWindow: 64000, maxTokens: 8000 })
    expect(ctx.llm.resolveModelInfo).toHaveBeenCalledExactlyOnceWith(selected.provider, selected.model)
    expect(ctx.agentDefaultModel.saveSelection).not.toHaveBeenCalled()
  })

  it.each([
    ['synthetic-display-name', 'synthetic-current-provider'],
    ['openai-responses-a1b2c3d4e5f6', 'synthetic-current-provider'],
    ['deepseek-default', 'deepseek-official'],
  ])('does not rewrite an unavailable saved provider %s even when %s is available', async (provider, available) => {
    const selected = { provider, model: 'synthetic-model' }, original = new Error('Synthetic saved provider is unavailable')
    const ctx = { agentDefaultModel: { currentSelection: () => selected, saveSelection: vi.fn() },
      llm: { resolveModelInfo: vi.fn(async actual => {
        if (actual !== available) throw original
        return { context: { contextWindow: 64000 }, defaultMaxTokens: 8000 }
      }) },
      settings: { describe: () => provider === 'deepseek-default' ? [] : [
        { ns: 'llm-pi-ai', value: { providers: { [available]: { displayName: provider, models: [{ id: selected.model }] } } } },
        { ns: 'eleckoi-client-models', value: { entries: { [available]: { model: selected.model } } } },
      ] } }
    await expect(currentRequestSnapshot(ctx)).rejects.toBe(original)
    expect(ctx.llm.resolveModelInfo).toHaveBeenCalledExactlyOnceWith(provider, selected.model)
    expect(ctx.agentDefaultModel.saveSelection).not.toHaveBeenCalled()
    expect(ctx.agentDefaultModel.currentSelection()).toEqual(selected)
  })

  it('restores the Session model snapshot from its own saved selection while the global default is unavailable', async () => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-session-model-'))
    const selected = { provider: 'synthetic-current-provider', model: 'synthetic-model', reasoningEffort: 'low' }
    const ctx = { agentDefaultModel: { currentSelection: vi.fn(() => ({ provider: 'unavailable-other-provider', model: 'another-model' })), saveSelection: vi.fn() },
      llm: { resolveModelInfo: async provider => {
        if (provider !== selected.provider) throw new Error('Synthetic default is unavailable')
        return { context: { contextWindow: 64000 }, defaultMaxTokens: 8000 }
      } },
      settings: { describe: () => [{ ns: 'eleckoi-client-models', value: { entries: { [selected.provider]: { parameters: { [selected.model]: { temperature: .4 } } } } } }] } }
    try {
      writeSessionSnapshot(root, 'synthetic-session', { conversationId: 'synthetic-conversation', model: { provider: 'different-provider', model: 'different-model' } })
      await refreshSessionModelSnapshot(ctx, root, 'synthetic-session', selected)
      expect(JSON.parse(readFileSync(join(root, 'synthetic-session.json'), 'utf8')).model).toEqual({
        configId: selected.provider, ...selected, temperature: .4, maxTokens: 8000, contextWindow: 64000,
      })
      expect(ctx.agentDefaultModel.currentSelection).not.toHaveBeenCalled()
      expect(ctx.agentDefaultModel.saveSelection).not.toHaveBeenCalled()
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('carries saved sampling and compaction parameters into main and subagent request snapshots', () => {
    const ctx = { settings: { describe: () => [{ ns: 'eleckoi-client-models', value: { entries: {
      'example-provider': { parameters: { 'example-model': { temperature: 0, topP: 0.96, autoCompactTokenLimit: 32000, reasoningEffort: 'high' } } },
    } } }] } }
    expect(requestSnapshot(ctx, { provider: 'example-provider', model: 'example-model' }, { context: { contextWindow: 65536 }, defaultMaxTokens: 8192 }))
      .toMatchObject({ temperature: 0, topP: 0.96, autoCompactTokenLimit: 32000, maxTokens: 8192, contextWindow: 65536, reasoningEffort: 'high' })
    expect(requestSnapshot(ctx, { provider: 'example-provider', model: 'example-model', reasoningEffort: 'low' },
      { context: { contextWindow: 65536 }, defaultMaxTokens: 8192 })).toMatchObject({ reasoningEffort: 'low' })
  })

  it.each([
    { limit: 7000, compact: true },
    { limit: 12000, compact: false },
    { limit: undefined, compact: false },
    { limit: 7000, compact: true, sessionContextWindow: 20000 },
  ])('applies the saved $limit threshold to automatic step compaction', async ({ limit, compact, sessionContextWindow }) => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-auto-compaction-'))
    const ctx = new Context()
    const calls = []
    const events = []
    const selection = { provider: 'synthetic', model: 'synthetic-model' }
    ctx.provide('agentDefaultModel', { currentSelection: () => selection })
    ctx.provide('settings', { describe: () => [{ ns: 'eleckoi-client-models', value: { entries: {
      synthetic: { parameters: { 'synthetic-model': { autoCompactTokenLimit: limit, contextWindowTokens: sessionContextWindow } } },
    } } }] })
    try {
      for (const plugin of [LlmRuntime, SessionStore, PersistedSessionData, SessionProjectionRegistry, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry, TokenMeter]) {
        await ctx.plugin(plugin)
      }
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
      class Adapter extends LlmAdapter {
        async resolveModel(provider, model) {
          return { provider, id: model, name: 'Synthetic model', context: { contextWindow: 1_000_000 }, defaultMaxTokens: 8192 }
        }
        async *stream(request) {
          calls.push(request)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: request.purpose === 'compaction' ? 'Synthetic summary.' : 'Synthetic reply.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
      ctx.llm.registerAdapter(['synthetic'], new Adapter())
      const snapshot = await currentRequestSnapshot(ctx)
      const preset = materializeAgentPreset(join(root, 'presets'), resolve('apps/desktop/resources/dsh/agent-preset-template/agent.cordis.yml'), {
        id: 'synthetic-preset', name: 'Synthetic preset', versionId: 'synthetic-version', roleplayPlan: { steps: [] },
      }, { disabledGroupIds: [] }, snapshot)
      const definition = JSON.parse(readFileSync(join(root, 'presets', preset.id, 'preset.json'), 'utf8'))
      const config = definition.plugins.find(plugin => plugin.id === 'compaction').config
        .find(plugin => plugin.id === 'compaction-basic').config
      await ctx.plugin(BasicCompactionEngine, config)
      await ctx.plugin(AgentLoop, { agents: [] })
      const { agent } = await ctx.agents.create({
        sessionId: SessionId('synthetic-session'), agentOptions: selection,
      })
      ctx.on('session/event', (session, event) => { if (session === agent.session) events.push(event) })
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic history. '.repeat(1800) }], source: { kind: 'user' } }))
      await agent.whenIdle()
      const pressure = ctx.tokenMeter.measure(agent.session).totalTokens
      expect(pressure).toBeGreaterThan(7000)
      expect(pressure).toBeLessThan(12000)
      expect(calls.filter(request => request.purpose === 'compaction')).toHaveLength(0)

      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Synthetic next input.' }], source: { kind: 'user' } }))
      await agent.whenIdle()
      expect(calls.filter(request => request.purpose === 'compaction')).toHaveLength(compact ? 1 : 0)
      expect(events.some(event => event.type === 'compaction/end')).toBe(compact)
      expect(snapshot.contextWindow).toBe(sessionContextWindow ?? 1_000_000)
      expect(config).toMatchObject({ thresholdRatio: limit === undefined ? 0.8 : limit / 1_000_000, quoteTokens: 0 })
      if (compact) {
        expect(ctx.tokenMeter.measure(agent.session).totalTokens).toBeLessThan(7000)
        expect(calls.at(-2).purpose).toBe('compaction')
        expect(calls.at(-1).purpose).not.toBe('compaction')
      }
      expect(agent.status).toBe('idle')
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it.each(['automatic', 'manual'])('compacts native roleplay history in %s mode and continues from the checkpoint', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-native-roleplay-compaction-'))
    const ctx = new Context()
    const sessionId = SessionId('synthetic-roleplay-compaction')
    const selection = { provider: 'synthetic', model: 'synthetic-model' }
    const requests = []
    const contextWindow = 1_048_576
    const maxOutputTokens = 256_000
    const oldResult = 'Old scene result. ' + 'o'.repeat(400_000)
    const currentResult = 'Current scene result. ' + 'c'.repeat(3_000_000)
    const speeches = { speaker_1: 'Raven', content_1: 'The silver key is under the bridge.',
      speaker_2: 'Finch', content_2: 'I will meet you there at dawn.' }
    const delegatedText = 'Owl: I will guard the trail.'
    const checkpoint = 'Synthetic checkpoint. ' + Object.values(speeches).join(' ')
    const customInstructions = 'Summarize all characters and scene facts.'
    const blocks = request => request.messages.flatMap(message => message.content)
    const resultText = (request, text) => request.messages.some(message =>
      message.role === 'tool' && message.content.some(block => block.text === text))
    const assertPaired = request => {
      const calls = blocks(request).filter(block => block.type === 'tool-call').map(block => block.id)
      const results = request.messages.filter(message => message.role === 'tool').map(message => message.toolCallId)
      expect(calls.length).toBeGreaterThan(0)
      expect(results).toEqual(calls)
    }
    let lookupResult = oldResult
    let lookupNext = true
    try {
      for (const plugin of [LlmRuntime, SessionStore, PersistedSessionData, SessionProjectionRegistry, SessionQueryEngine, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry, TokenMeter]) {
        await ctx.plugin(plugin)
      }
      const inputContinuations = await ctx.sessionProjections.register(inputContinuationsProjection)
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
      class Adapter extends LlmAdapter {
        async resolveModel(provider, model) {
          return { provider, id: model, name: 'Synthetic model', context: { contextWindow }, defaultMaxTokens: maxOutputTokens }
        }
        async *stream(request) {
          requests.push(request)
          if (request.purpose === 'compaction') {
            const hasSpeeches = blocks(request).some(block => block.type === 'tool-call'
              && block.name === ROLEPLAY_REPLY_TOOL && block.arguments === JSON.stringify(speeches))
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: hasSpeeches ? checkpoint : 'Missing roleplay history.' } }
          } else {
            const lookup = lookupNext
            lookupNext = false
            if (lookup && lookupResult === oldResult) {
              yield { type: 'block-start', index: 0, blockType: 'reasoning' }
              yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'Synthetic original reasoning.' } }
            }
            const index = lookup && lookupResult === oldResult ? 1 : 0
            const block = { type: 'tool-call', id: 'tool-' + requests.length, name: lookup ? 'lookup_scene' : ROLEPLAY_REPLY_TOOL,
              arguments: JSON.stringify(lookup ? {} : lookupResult === oldResult ? speeches : { speaker_1: 'Finch', content_1: 'We continue the scene.' }) }
            yield { type: 'block-start', index, blockType: 'tool-call' }
            yield { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments }
            yield { type: 'block-end', index, block }
          }
          if (request.purpose !== 'compaction') {
            yield { type: 'usage', usage: { inputTokens: ctx.tokenMeter.measureRequest(request), outputTokens: 12 } }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
      ctx.llm.registerAdapter(['synthetic'], new Adapter())
      const thresholdRatio = 0.8
      const headroomTokens = 65_536
      // DSH only deducts output reservations from retained history, not the pressure threshold.
      const threshold = Math.floor(Math.min(contextWindow * thresholdRatio, contextWindow - headroomTokens))
      await ctx.plugin(BasicCompactionEngine, { thresholdRatio, headroomTokens, quoteTokens: 0, maxTokens: 8192 })
      const scriptMarker = 'Synthetic author request marker.'
      ctx.provide('eleckoiAuthorScriptsApi', { hasPromptTransforms: () => true, async transformPrompt(_, json) {
        const messages = JSON.parse(json)
        messages.push({ role: 'system', content: [{ type: 'text', text: scriptMarker }] })
        return JSON.stringify(messages)
      } })
      await ctx.plugin(AgentLoop, { agents: [] })
      const { agent } = await ctx.agents.create({ sessionId, agentOptions: selection })
      const cast = [{ id: 'raven', name: 'Raven' }, { id: 'finch', name: 'Finch' }]
      const contexts = runtimeContextsFor(sessionId, { conversationContext: { history: [], cast } })
      writeSessionSnapshot(root, sessionId, { conversationId: 'synthetic-roleplay-chat', historyCompactionInstructions: customInstructions })
      const capture = vi.fn()
      const readHistory = createRoleplayHistoryReader(ctx)
      installRoleplayReply(agent, () => true, () => ({ cast }))
      installRequestConfig(agent.ctx, root, sessionId, readHistory)
      installConversationContext(agent, inputContinuations, root, { capture }, contexts, readHistory)
      agent.ctx.tools.register(defineTool({ name: 'lookup_scene', description: 'Synthetic scene lookup', parameters: {},
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        async execute() { return lookupResult } }))
      const send = async text => {
        agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
        await agent.whenIdle()
        expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end').data.reason.kind).toBe('completed')
      }

      await send('First turn. ' + 'h'.repeat(60_000))
      const original = agent.session.deriveMessages()
      const delegated = createUserMessage({ source: { kind: DELEGATED_REPLY_NOTICE }, content: [{ type: 'text', text: delegatedText }] })
      agent.session.append('user/message', delegated, { surfaceOp: 'append' })
      const next = requests.length
      lookupResult = currentResult
      await send('Second turn.')
      const second = requests[next]
      expect(second.purpose).toBeUndefined()
      expect(Math.round(ctx.tokenMeter.measureRequest(second) / contextWindow * 100)).toBe(11)
      const pressure = ctx.sessionProjections.snapshot(agent.session).values.contextPressure
      expect(pressure.contextWindow).toBe(contextWindow)
      expect(Math.round(pressure.projectedTokens / contextWindow * 100)).toBe(11)
      expect(resultText(second, oldResult)).toBe(true)
      for (const message of original.filter(message => ['model', 'tool'].includes(message.source.kind))) {
        expect(second.messages.find(item => item.id === message.id)).toBe(message)
      }
      expect(second.messages.filter(message => message.id === delegated.id)).toEqual([delegated])
      assertPaired(second)
      expect(requests.filter(request => request.purpose === 'compaction')).toHaveLength(0)

      if (mode === 'automatic') {
        const measure = vi.spyOn(ctx.tokenMeter, 'measureRequest')
        const beforeThird = requests.length
        lookupNext = true
        await send('Third turn. Look up the latest scene before replying.')
        expect(requests.slice(beforeThird).map(request => request.purpose)).toEqual([undefined, 'compaction', undefined])
        expect(Math.round(ctx.tokenMeter.measureRequest(requests[beforeThird]) / contextWindow * 100)).toBe(11)
        const crossed = measure.mock.calls.find(([request]) => resultText(request, oldResult) && resultText(request, currentResult))
        expect(crossed).toBeDefined()
        expect(ctx.tokenMeter.measureRequest(crossed[0])).toBeGreaterThanOrEqual(threshold)
        measure.mockRestore()
      } else {
        await expect(ctx.get('compaction').compactNow(agent, new AbortController().signal)).resolves.not.toBeNull()
        await send('Continue from the checkpoint.')
      }

      const summaries = requests.filter(request => request.purpose === 'compaction')
      expect(summaries).toHaveLength(1)
      const [summary] = summaries
      expect(blocks(summary).some(block => block.text === scriptMarker)).toBe(false)
      expect(resultText(summary, oldResult)).toBe(true)
      expect(blocks(summary)).toContainEqual({ type: 'reasoning', text: 'Synthetic original reasoning.' })
      expect(blocks(summary).filter(block => block.type === 'tool-call' && block.arguments === JSON.stringify(speeches))).toHaveLength(1)
      expect(summary.messages.filter(message => message.id === delegated.id)).toEqual([delegated])
      expect(summary.messages.at(-1).content[0].text).toContain(customInstructions)
      assertPaired(summary)
      const final = requests.at(-1)
      expect(blocks(final).some(block => block.text === scriptMarker)).toBe(true)
      expect(ctx.tokenMeter.measureRequest(final)).toBeLessThan(threshold)
      expect(blocks(final).some(block => block.type === 'text' && block.text.includes(checkpoint))).toBe(true)
      expect(resultText(final, oldResult)).toBe(false)
      expect(resultText(final, currentResult)).toBe(mode === 'automatic')
      assertPaired(final)
      expect(capture.mock.calls.at(-1)[1].messages).toBe(final.messages)
      const events = agent.session.snapshotEvents()
      if (mode === 'automatic') {
        const currentInput = events.findLast(event => event.type === 'user/message' && event.data.source.kind === 'user')
        expect(summary.messages.some(message => message.id === currentInput.data.id)).toBe(true)
        expect(final.messages.some(message => message.id === currentInput.data.id)).toBe(false)
        expect(capture.mock.calls.at(-1)[3]).toMatchObject({ round: 3, turn: 3, step: 2, inputMessageId: currentInput.data.id })
      }
      expect(events.filter(event => event.type === 'compaction/end').flatMap(event => event.data.error ?? [])).toEqual([])
      expect(events.filter(event => event.type === 'compaction/summary')).toHaveLength(1)
      expect(events.filter(event => event.type === 'tool/result' && event.data.meta?.source !== ROLEPLAY_REPLY_SOURCE)
        .map(event => event.data.message.content[0].text))
        .toEqual(mode === 'automatic' ? [oldResult, currentResult] : [oldResult])
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it.each(['automatic', 'request recovery', 'manual'])('resumes unfiltered long history after a summary overflows (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'eleckoi-overflow-compaction-'))
    const ctx = new Context()
    const selection = { provider: 'synthetic-overflow', model: 'synthetic-model' }
    const capacity = 1_048_576, completion = 256_000
    const requests = []
    let legacy = true, lookup = false
    try {
      for (const plugin of [LlmRuntime, SessionStore, PersistedSessionData, SessionProjectionRegistry, SessionQueryEngine, SystemPrompt, ToolRuntime, NativeToolExecutor, AgentRegistry, TokenMeter]) {
        await ctx.plugin(plugin)
      }
      const inputContinuations = await ctx.sessionProjections.register(inputContinuationsProjection)
      await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions'), compression: 'none' })
      class Adapter extends LlmAdapter {
        async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: capacity }, defaultMaxTokens: completion } }
        async *stream(request) {
          const tools = request.messages.filter(message => message.role === 'tool')
          const toolCharacters = tools.flatMap(message => message.content).reduce((count, block) => count + block.text.length, 0)
          // The local meter charges a quarter token per character. This model's
          // synthetic tokenizer prices the CJK tool output at one token per character.
          const inputTokens = ctx.tokenMeter.measureRequest(request) + toolCharacters * .75
          const rejected = !legacy && inputTokens + request.maxTokens > capacity
          requests.push({ request, rejected, toolCharacters })
          if (rejected) {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, message: 'Synthetic provider rejected an oversized request.' } } }
            return
          }
          if (legacy && lookup) {
            lookup = false
            const block = { type: 'tool-call', id: `history-lookup-${requests.length}`, name: 'lookup_scene', arguments: '{}' }
            yield { type: 'block-start', index: 0, blockType: 'tool-call' }
            yield { type: 'block-end', index: 0, block }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
            return
          }
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: request.purpose === 'compaction' ? '旧场景的摘要。' : '角色成功接着聊了。' } }
          if (request.purpose !== 'compaction') {
            yield { type: 'usage', usage: { inputTokens: legacy ? 149524 : inputTokens, outputTokens: 12 } }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
      ctx.llm.registerAdapter([selection.provider], new Adapter())
      const thresholdRatio = mode === 'automatic' ? .25 : .8
      await ctx.plugin(BasicCompactionEngine, { thresholdRatio, quoteTokens: 0, maxTokens: 8192 })
      await ctx.plugin(AgentLoop, { agents: [] })
      const sessionId = SessionId('long-history-synthetic')
      const { agent } = await ctx.agents.create({ sessionId, agentOptions: selection })
      writeSessionSnapshot(root, sessionId, { conversationId: 'long-history-synthetic' })
      installRequestConfig(agent.ctx, root, sessionId)
      installConversationContext(agent, inputContinuations, root, { capture() {} }, runtimeContextsFor(sessionId, { conversationContext: { history: [] } }),
        createRoleplayHistoryReader(ctx))
      const project = agent.projectModelRequest
      agent.projectModelRequest = async (...args) => {
        const request = await project(...args)
        if (!legacy) return request
        return { ...request, messages: request.messages.filter(message => message.role !== 'tool'
          && !message.content.some(block => block.type === 'tool-call')) }
      }
      agent.ctx.tools.register(defineTool({ name: 'lookup_scene', description: 'Synthetic scene lookup', parameters: {},
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        async execute() { return '设'.repeat(140_000) } }))
      const send = async text => {
        agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
        await agent.whenIdle()
        expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end').data.reason.kind).toBe('completed')
      }
      for (let index = 0; index < 8; index += 1) {
        lookup = true
        await send(`旧场景 ${index}`)
      }
      const originalResults = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
      expect(originalResults).toHaveLength(8)
      const beforeUpgrade = requests.length
      const pressure = ctx.sessionProjections.snapshot(agent.session).values.contextPressure
      expect(Math.round(pressure.projectedTokens / pressure.contextWindow * 100)).toBe(14)
      expect(requests.some(({ request }) => request.purpose === 'compaction')).toBe(false)

      legacy = false
      if (mode === 'manual') await expect(ctx.compaction.compactNow(agent, new AbortController().signal)).resolves.not.toBeNull()
      await send('接着旧场景继续。')
      const current = requests.slice(beforeUpgrade)
      expect(current.map(({ request, rejected }) => [request.purpose, rejected])).toEqual([
        ...(mode === 'request recovery' ? [[undefined, true]] : []), ['compaction', true], ['compaction', false], [undefined, false],
      ])
      const [oversized, summary, final] = current.slice(-3)
      expect(oversized.toolCharacters).toBe(1_120_000)
      expect(summary.toolCharacters).toBeGreaterThan(0)
      expect(final.toolCharacters).toBeGreaterThan(0)
      expect(summary.toolCharacters + final.toolCharacters).toBe(oversized.toolCharacters)
      for (const { request } of current) {
        const calls = request.messages.flatMap(message => message.content).filter(block => block.type === 'tool-call').map(block => block.id)
        expect(request.messages.filter(message => message.role === 'tool').map(message => message.toolCallId)).toEqual(calls)
      }
      expect(final.request.messages.some(message => message.source?.kind === 'compact-checkpoint')).toBe(true)
      expect(final.request.messages.some(message => message.content.some(block => block.text === '接着旧场景继续。'))).toBe(true)
      const events = agent.session.snapshotEvents()
      expect(events.filter(event => event.type === 'compaction/summary')).toHaveLength(1)
      expect(events.filter(event => event.type === 'tool/result')).toEqual(originalResults)
      await ctx.sessions.flush(agent.session)
      const reader = await ctx.sessionPersistence.open(sessionId, 'read')
      try {
        const persisted = await reader.read()
        expect(persisted.events.filter(event => event.type === 'tool/result')).toEqual(originalResults)
        expect(persisted.events.filter(event => event.type === 'compaction/end')).toEqual([
          expect.objectContaining({ data: expect.not.objectContaining({ error: expect.anything() }) })
        ])
      } finally { await reader.close() }
    } finally {
      await ctx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)

  it('sends a custom profile reasoning effort through the official Responses serializer', async () => {
    const requests = []
    const server = createServer(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      requests.push(JSON.parse(Buffer.concat(chunks).toString()))
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Synthetic request captured.' } }))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: 'synthetic-probe-value', source: 'test' }) })
    try {
      await ctx.plugin(LlmRuntime)
      const baseURL = `http://127.0.0.1:${server.address().port}/v1`
      await ctx.plugin(piAi, { providers: { 'example-provider': {
        baseURL,
        api: 'openai-responses',
        apiKeyEnv: 'SYNTHETIC_KEY',
        retryPolicy: { mode: 'normal', maxRetries: 0 },
        models: [{ id: 'example-model', reasoningEfforts: { off: null, low: 'low', high: 'high' } }],
      } } })
      const assembler = new BlockAssembler()
      for await (const chunk of ctx.llm.stream({
        provider: 'example-provider',
        model: 'example-model',
        reasoningEffort: 'high',
        maxTokens: 128,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Synthetic input.' }] }],
        signal: AbortSignal.timeout(5000),
      })) assembler.push(chunk)
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ reasoning: { effort: 'high' } })
      expect(assembler.finish.kind).toBe('error')
    } finally {
      await ctx.fiber.dispose()
      server.closeAllConnections()
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }, 15_000)
})
