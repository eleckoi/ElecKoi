// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { useChatSessions } from '../../src/modules/chat/hooks/useChatSessions.js'

describe('conversation display ownership', () => {
  it('opens a new branch once and returns to the original when the branch is deleted', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const original = { id: 'original', title: '合成对话', metadata: { characterId: 'synthetic-character' } }
    const branch = { ...original, id: 'branch', title: '合成对话（分支）' }
    const details = conversation => ({ conversation, metadata: conversation.metadata, runtimeSessionId: `session-${conversation.id}`,
      messages: [{ id: 'reply', role: 'assistant', content: '原回复', conversationId: conversation.id, branchEventSeq: 12 }], hasMore: false })
    const listeners = new Set()
    let catalog = { status: 'ready', items: [original], error: '' }
    let snapshot
    function select(conversation) {
      const id = conversation?.id || ''
      snapshot = { details: { id, status: id ? 'ready' : 'idle', details: conversation ? details(conversation) : null }, stream: { id, status: 'idle' } }
      for (const listener of listeners) listener()
      return snapshot.details.details
    }
    select(original)
    let finishFork
    const model = {
      getSnapshot: () => catalog, subscribe: () => () => {},
      getChatSnapshot: () => snapshot, getDetailsSnapshot: () => snapshot.details,
      subscribeChat: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      refresh: async () => catalog.items, readModelSelection: async () => ({}),
      fork: vi.fn(() => new Promise(resolve => { finishFork = resolve })),
      open: vi.fn(async id => select(catalog.items.find(item => item.id === id))),
      delete: vi.fn(async id => {
        catalog = { ...catalog, items: catalog.items.filter(item => item.id !== id) }
        select(null)
      }),
    }
    let chat, pending
    const props = { conversations: model, characters: [], modelConfigs: [], setStatus: () => {}, setActiveSectionState: () => {} }
    function Probe() {
      chat = useChatSessions(props)
      return null
    }
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(<Probe />))
      const message = chat.messages[0]
      await act(async () => {
        pending = chat.branchFromMessage(message)
        void chat.branchFromMessage(message)
      })
      expect(model.fork).toHaveBeenCalledExactlyOnceWith(original.id, 12, branch.title)
      expect(chat.branching).toBe(true)
      await act(async () => {
        catalog = { ...catalog, items: [original, branch] }
        finishFork(branch.id)
        await pending
      })
      expect(chat.sessionId).toBe(branch.id)
      await act(async () => chat.removeHistoryChat(branch.id))
      expect(model.delete).toHaveBeenCalledExactlyOnceWith(branch.id)
      expect(chat.sessionId).toBe(original.id)
      expect(chat.messages[0]).toMatchObject({ content: '原回复', conversationId: original.id })
    } finally { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() }
  })

  it.each([false, true])('retains character ownership during local history deletion (next open fails=%s)', async fails => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const records = ['a', 'b'].map(key => ({ id: `history-${key}`, title: `Synthetic ${key}`,
      runtimeSessionId: `runtime-${key}`, metadata: { characterId: 'synthetic-character', characterName: 'Synthetic role' } }))
    const details = record => ({ conversation: record, metadata: record.metadata, runtimeSessionId: record.runtimeSessionId,
      messages: [{ id: `reply-${record.id}`, role: 'assistant', content: 'Synthetic reply', sequence: 1 }], hasMore: false })
    let catalog = { status: 'ready', items: records, error: '' }
    let snapshot = { details: { id: records[0].id, status: 'ready', details: details(records[0]) }, stream: { id: records[0].id, status: 'idle' } }
    const catalogListeners = new Set(), listeners = new Set()
    const publish = () => { for (const listener of [...listeners, ...catalogListeners]) listener() }
    let finishDelete, finishOpen
    const deletion = new Promise(resolve => { finishDelete = resolve })
    const opening = new Promise((resolve, reject) => { finishOpen = () => fails ? reject(new Error('Synthetic open failed')) : resolve(details(records[1])) })
    const model = {
      getSnapshot: () => catalog, subscribe: callback => { catalogListeners.add(callback); return () => catalogListeners.delete(callback) },
      getChatSnapshot: () => snapshot, getDetailsSnapshot: () => snapshot.details,
      subscribeChat: callback => { listeners.add(callback); return () => listeners.delete(callback) },
      refresh: async () => catalog.items, readModelSelection: async () => ({}),
      activate: vi.fn(() => {}),
      delete: vi.fn(async () => {
        snapshot = { details: { id: '', status: 'idle', details: null }, stream: { id: '', status: 'idle' } }
        publish()
        await deletion
        catalog = { ...catalog, items: records.slice(1) }; publish()
      }),
      open: vi.fn(async () => {
        const next = await opening
        snapshot = { details: { id: records[1].id, status: 'ready', details: next }, stream: { id: records[1].id, status: 'idle' } }
        publish(); return next
      }),
    }
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    let chat, pending
    const seen = []
    const props = { conversations: model, characters: [], modelConfigs: [], setStatus: () => {}, setActiveSectionState: () => {} }
    function Probe() {
      chat = useChatSessions(props)
      seen.push({ id: chat.sessionId, character: chat.chatCharacter.character_id })
      return null
    }
    try {
      await act(async () => root.render(<Probe />))
      await act(async () => chat.openHistory())
      seen.length = 0
      await act(async () => { pending = chat.removeHistoryChat(records[0].id).catch(error => error) })
      expect(chat.sessionId).toBe(records[0].id)
      expect(chat.chatCharacter.character_id).toBe('synthetic-character')
      await act(async () => { finishDelete(); await Promise.resolve() })
      expect(model.open).toHaveBeenCalledWith(records[1].id)
      expect(chat.chatCharacter.character_id).toBe('synthetic-character')
      expect(seen.every(frame => frame.id && frame.character === 'synthetic-character')).toBe(true)
      await act(async () => { finishOpen(); await pending })
      expect(chat.historyOpen).toBe(true)
      expect(chat.sessionId).toBe(fails ? '' : records[1].id)
      if (!fails) expect(model.activate).not.toHaveBeenCalledWith('')
      else expect(model.activate).toHaveBeenCalledWith('')
    } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() }
  })
  it.each(['send', 'regenerate'].flatMap(kind => [
    ...['complete', 'cancelled', 'error'].map(outcome => [kind, outcome, false]),
    [kind, 'cancelled', true],
  ]))('switches characters during %s without borrowing another conversation state (%s, return before stopping: %s)', async (kind, outcome, revisit) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const records = ['a', 'b'].map(key => ({ id: `chat-${key}`, title: `Synthetic ${key}`,
      runtimeSessionId: `session-${key}`, metadata: { characterId: `character-${key}` } }))
    const details = new Map(records.map(record => [record.id, { conversation: record, metadata: record.metadata,
      runtimeSessionId: record.runtimeSessionId, messages: [{ id: `input-${record.id}`, role: 'user', content: 'Synthetic previous input',
        conversationId: record.id, sessionEventSeq: 2, sequence: 2 }], hasMore: false }]))
    const runs = new Map(), listeners = new Set(), streamListeners = new Set()
    let snapshot
    const publish = id => {
      snapshot = { details: { id, status: 'ready', details: details.get(id) },
        stream: { id, status: runs.has(id) ? 'running' : 'idle', runId: runs.has(id) ? `session-${id.slice(-1)}` : '', content: '', process: [] } }
      for (const listener of [...listeners, ...streamListeners]) listener()
    }
    publish('chat-a')
    const catalog = { status: 'ready', items: records, error: '' }
    const model = {
      getSnapshot: () => catalog, subscribe: () => () => {}, getDetailsSnapshot: () => snapshot.details,
      getChatSnapshot: () => snapshot, getStreamSnapshot: () => snapshot.stream,
      subscribeChat: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      subscribeStream: listener => { streamListeners.add(listener); return () => streamListeners.delete(listener) },
      refresh: async () => records, open: vi.fn(async id => { publish(id); return details.get(id) }),
      readModelSelection: async () => ({ provider: 'synthetic', model: 'synthetic' }),
      send: vi.fn(input => new Promise((resolve, reject) => { runs.set(input.conversationId, { input, resolve, reject }); publish(input.conversationId) })),
      cancelRequest: vi.fn(async (id, requestId) => {
        expect(runs.get(id).input.requestId).toBe(requestId)
        finish(id, 'cancelled'); return true
      }),
      invalidateDetails: vi.fn(),
    }
    model.regenerateFromMessage = model.send
    function finish(id, result = 'complete') {
      const run = runs.get(id); runs.delete(id)
      const record = details.get(id)
      const next = { ...record, messages: [{ id: `reply-${id}`, conversationId: id, role: 'assistant',
        content: `Reply ${id}`, status: 'complete', sequence: 1 }] }
      details.set(id, next)
      if (snapshot.details.id === id) publish(id)
      if (result === 'error') run.reject(new Error(`Synthetic failure ${id}`))
      else run.resolve({ details: next, cancelled: result === 'cancelled' })
    }
    const props = { conversations: model, characters: [], modelConfigs: [{ id: 'synthetic', model: 'synthetic' }],
      setStatus: vi.fn(), setActiveSectionState: vi.fn(), notify: vi.fn() }
    const container = document.createElement('div'); document.body.append(container)
    const root = createRoot(container)
    let chat
    function Probe() { chat = useChatSessions(props); return null }
    let first, second
    try {
      await act(async () => root.render(<Probe />))
      await act(async () => { first = kind === 'send' ? chat.sendMessage(null, 'Input A')
        : chat.regenerateReply({ targetMessageId: 'input-chat-a', replacementMessage: 'Revised input A' }) })
      expect(chat.isSending).toBe(true)
      const character = { id: 'character-b', name: 'Synthetic B' }
      if (kind === 'send' && outcome === 'complete') {
        let finishRefresh
        const waitingRefresh = new Promise(resolve => { finishRefresh = () => resolve(records) })
        const refresh = vi.spyOn(model, 'refresh').mockResolvedValueOnce(records).mockReturnValueOnce(waitingRefresh)
        const opened = vi.fn()
        try {
          await act(async () => { void chat.openCharacterChat(character, { keepSection: true }).then(opened) })
          expect(refresh).toHaveBeenCalledTimes(2)
          expect(opened).toHaveBeenCalledOnce()
          expect(props.setActiveSectionState).not.toHaveBeenCalled()
        } finally {
          await act(async () => finishRefresh())
          refresh.mockRestore()
        }
      } else await act(async () => chat.openCharacterChat(character))
      expect(chat.sessionId).toBe('chat-b')
      expect(chat.isSending).toBe(false)
      expect(model.cancelRequest).not.toHaveBeenCalled()
      await act(async () => { second = chat.sendMessage(null, 'Input B') })
      expect([...runs.keys()]).toEqual(['chat-a', 'chat-b'])
      await act(async () => chat.setInput('Unsent draft B'))
      if (revisit) {
        await act(async () => chat.loadChat('chat-a'))
        expect(chat.isSending).toBe(true)
        await act(async () => chat.stopSend())
        await act(async () => { await first })
        expect(model.cancelRequest.mock.calls[0][0]).toBe('chat-a')
        expect([...runs.keys()]).toEqual(['chat-b'])
        await act(async () => chat.loadChat('chat-b'))
      } else await act(async () => { finish('chat-a', outcome); await first })
      expect(chat.sessionId).toBe('chat-b')
      expect(chat.isSending).toBe(true)
      if (!revisit) expect(chat.input).toBe('Unsent draft B')
      expect(chat.messages.every(message => message.conversationId === 'chat-b')).toBe(true)
      expect(model.open.mock.calls.at(-1)).toEqual(['chat-b'])
      await act(async () => chat.stopSend())
      await act(async () => { await second })
      expect(model.cancelRequest).toHaveBeenCalledTimes(revisit ? 2 : 1)
      expect(model.cancelRequest.mock.calls.at(-1)[0]).toBe('chat-b')
      expect(chat.isSending).toBe(false)
      await act(async () => chat.loadChat('chat-a'))
      expect(chat.messages.at(-1).content).toBe('Reply chat-a')
    } finally {
      for (const id of [...runs.keys()]) finish(id)
      await act(async () => { await Promise.allSettled([first, second]); root.unmount() })
      container.remove(); vi.unstubAllGlobals()
    }
  })

  it.each([false, true])('clears a deactivated conversation and rejects an outstanding open (%s)', async pendingOpen => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const conversation = { id: 'synthetic-deleted-chat', title: 'Synthetic chat',
      runtimeSessionId: 'synthetic-deleted-session', metadata: { characterId: 'synthetic-character' } }
    const details = { conversation, metadata: conversation.metadata, runtimeSessionId: conversation.runtimeSessionId,
      messages: [{ id: 'synthetic-message', role: 'assistant', content: 'Synthetic reply', sequence: 1 }],
      hasMore: false, beforeSequence: null }
    const catalog = { status: 'ready', items: [conversation], error: '' }
    let snapshot = { details: { id: conversation.id, status: 'ready', details },
      stream: { id: conversation.id, status: 'idle', content: '', process: [] } }
    const listeners = new Set()
    const publish = next => { snapshot = next; for (const listener of listeners) listener() }
    let finishOpen
    const model = {
      getSnapshot: () => catalog, subscribe: () => () => {},
      getDetailsSnapshot: () => snapshot.details, getChatSnapshot: () => snapshot,
      subscribeChat: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      readModelSelection: async () => ({ provider: '', model: '' }),
      activate: vi.fn(), open: () => new Promise(resolve => { finishOpen = resolve }),
    }
    const props = { conversations: model, characters: [], modelConfigs: [],
      setStatus: vi.fn(), setActiveSectionState: vi.fn(), notify: vi.fn() }
    const container = document.createElement('div'); document.body.append(container)
    const root = createRoot(container)
    let chat
    function Probe() {
      chat = useChatSessions(props)
      return chat.sessionId ? <iframe title="Synthetic role frontend" /> : null
    }
    try {
      await act(() => root.render(<Probe />))
      await act(() => chat.setInput('Synthetic unsent draft'))
      let opening
      if (pendingOpen) await act(() => { opening = chat.loadChat(conversation.id) })
      for (const status of ['loading', 'error']) {
        await act(() => publish({ ...snapshot, details: { id: conversation.id, status, details: null } }))
        expect(chat.sessionId).toBe(conversation.id)
        expect(container.querySelector('iframe')).not.toBeNull()
      }
      // A completed deletion deactivates the catalog before its list refresh.
      await act(() => publish({ details: { id: '', status: 'idle', details: null },
        stream: { id: '', status: 'idle', content: '', process: [] } }))
      expect(chat.sessionId).toBe('')
      expect(chat.runtimeSessionId).toBe('')
      expect(chat.chatCharacter.character_id).toBe('')
      expect(chat.messages).toEqual([])
      expect(chat.input).toBe('')
      expect(container.querySelector('iframe')).toBeNull()
      expect(model.activate).toHaveBeenCalledWith('')
      if (pendingOpen) {
        await act(async () => { finishOpen(details); await opening })
        expect(chat.sessionId).toBe('')
        expect(container.querySelector('iframe')).toBeNull()
      }
    } finally {
      await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals()
    }
  })

  it('keeps the selected conversation and its opening together during repeated switches and delayed display projection', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const conversations = ['a', 'b'].map(key => ({
      id: `conversation-${key}`, title: `会话 ${key.toUpperCase()}`,
      runtimeSessionId: `session-${key}`, metadata: { characterId: `synthetic-${key}` },
    }))
    const catalog = { status: 'ready', items: conversations, error: '' }
    const makeDetails = (key, projected) => {
      const conversation = conversations.find(item => item.id === `conversation-${key}`)
      const content = `合成开场 ${key.toUpperCase()}`
      const displayContent = projected
        ? `<!-- eleckoi:rich-replacement:start --><section>合成展示 ${key.toUpperCase()}</section><!-- eleckoi:rich-replacement:end -->`
        : content
      return {
        conversation, metadata: conversation.metadata, runtimeSessionId: conversation.runtimeSessionId,
        messages: [{ id: 'opening', conversationId: conversation.id, runtimeSessionId: conversation.runtimeSessionId,
          role: 'assistant', content, displayContent, status: 'complete', sequence: 0 }],
        hasMore: false, beforeSequence: null,
      }
    }
    let snapshot
    const listeners = new Set()
    const publish = (key, projected) => {
      const details = makeDetails(key, projected)
      snapshot = {
        details: { id: details.conversation.id, status: 'ready', details },
        stream: { id: details.conversation.id, status: 'idle', content: '', process: [] },
      }
      for (const listener of listeners) listener()
    }
    publish('a', true)
    const model = {
      getSnapshot: () => catalog, subscribe: () => () => {},
      getDetailsSnapshot: () => snapshot.details, getChatSnapshot: () => snapshot,
      subscribeChat: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      refresh: async () => catalog.items,
      readModelSelection: async () => ({ provider: '', model: '' }),
      open: async id => {
        publish(id === 'conversation-a' ? 'a' : 'b', false)
        return snapshot.details.details
      },
    }
    const props = { conversations: model, characters: [], modelConfigs: [],
      setStatus: vi.fn(), setActiveSectionState: vi.fn(), notify: vi.fn() }
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    let chat
    function Probe() {
      chat = useChatSessions(props)
      const messages = React.useSyncExternalStore(chat.messageView.subscribe, chat.messageView.getSnapshot)
      return <div>
        <h1>{chat.currentTitle}</h1>
        {messages.map(item => <p key={item.renderKey || item.id}>{item.displayContent}</p>)}
      </div>
    }
    try {
      await act(async () => root.render(<Probe />))
      expect(container.querySelector('p').textContent).toContain('合成展示 A')
      for (const key of ['b', 'a', 'b', 'a']) {
        await act(async () => chat.loadChat(`conversation-${key}`))
        expect(container.querySelector('h1').textContent).toBe(`会话 ${key.toUpperCase()}`)
        expect(container.querySelector('p').textContent).toBe(`合成开场 ${key.toUpperCase()}`)
        // Display projection arrives after the raw Session/product snapshot.
        await act(async () => publish(key, true))
        expect(container.querySelector('p').textContent).toBe(makeDetails(key, true).messages[0].displayContent)
        expect(chat.messages[0].conversationId).toBe(chat.sessionId)
        expect(chat.messages[0].runtimeSessionId).toBe(chat.runtimeSessionId)
      }
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })
})
