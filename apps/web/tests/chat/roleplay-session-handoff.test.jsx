// @vitest-environment jsdom
import { renderNativeConversationContent } from '../helpers/NativeConversationPresentation.jsx';
import React, { act, createContext, useContext, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_DISPLAY_PREFERENCES } from '@shared/contracts/settings/schemas';
import { ChatPanel } from '../../src/modules/chat/components/ChatPanel.jsx';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { WithOfficialMarkdown } from '../helpers/officialMarkdown.jsx';
import { ChatFlow, chatFixture, turnNode } from '../helpers/officialChatView.jsx';

it('renders the supplied Session header action next to the roleplay title and keeps its navigation', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node), openChild = vi.fn(), refresh = vi.fn(async () => ({ presets: [] }));
  const dshConversation = { activeView: 'chat', tabs: [{ id: 'chat', label: '对话' }], renderView: () => null,
    renderHeaderActions: () => <><span data-official-preset="">合成正式预设</span><button aria-label="合成子智能体入口" onClick={openChild}>1 个子智能体</button></> };
  try {
    await act(async () => root.render(<ChatPanel renderConversationContent={renderNativeConversationContent} hasActiveChat hasCharacters currentTitle="合成角色" conversationId="synthetic-parent"
      persona={{}} messages={[]} input="" modelConfigs={[]} scrollRef={{ current: null }} dshConversation={dshConversation}
      presetCatalog={{ refresh }} />));
    const action = node.querySelector('.chat-header-title-cluster [aria-label="合成子智能体入口"]');
    expect(action).toBeTruthy();
    expect(node.querySelectorAll('[data-official-preset]')).toHaveLength(1);
    expect(node.querySelector('.chat-header-preset')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => action.click());
    expect(openChild).toHaveBeenCalledOnce();
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it('keeps the author UI registered across stream updates and releases it on chat change', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const unregister = vi.fn(), registerChatUi = vi.fn(() => unregister);
  const runtime = { registerChatUi };
  const connection = { getSnapshot: () => runtime };
  const conversationModel = { readInputDraft: vi.fn(() => '草稿'), submitInput: vi.fn(() => true) };
  const scrollRef = { current: null };
  const render = (id, content, onOpenHistory) => act(() => root.render(
    <MainPageContext.Provider value={{ characterConfiguration: { scriptRuntimeConnection: connection } }}>
      <ChatPanel hasActiveChat hasCharacters conversationId={id} conversationModel={conversationModel} persona={{}}
        renderConversationContent={renderNativeConversationContent} scrollRef={scrollRef}
        messages={[{ id: 'synthetic-turn', role: 'assistant', content, pending: true }]} input="" isSending
        onOpenHistory={onOpenHistory} />
    </MainPageContext.Provider>));
  try {
    const initialHistory = vi.fn(), latestHistory = vi.fn();
    await render('synthetic-first', '正在', initialHistory);
    const handlers = registerChatUi.mock.calls[0][1];
    await render('synthetic-first', '正在出字', latestHistory);
    expect(registerChatUi).toHaveBeenCalledTimes(1);
    expect(unregister).not.toHaveBeenCalled();
    expect(handlers['presentation.current']().messages[0].content).toBe('正在出字');
    expect(handlers['input.get']()).toEqual({ text: '草稿' });
    expect(handlers['input.send']()).toEqual({ submitted: true });
    handlers['chats.openHistory']();
    expect(latestHistory).toHaveBeenCalledOnce();
    expect(initialHistory).not.toHaveBeenCalled();
    await render('synthetic-other', '新的对话', latestHistory);
    expect(unregister).toHaveBeenCalledOnce();
    expect(registerChatUi).toHaveBeenLastCalledWith('synthetic-other', expect.any(Object));
  } finally { await act(() => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it('keeps settled message plugins idle while using the latest actions during streaming', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const scrollRef = { current: null }, persona = {}, chatDisplay = { ...DEFAULT_CHAT_DISPLAY_PREFERENCES, layout: 'agent' };
  const row = (id, turn) => ({ id, role: 'assistant', conversationId: 'synthetic-chat', runtimeSessionId: 'synthetic-runtime',
    dshTurn: turn, renderKey: `dsh-reply-synthetic-runtime-${turn}`, sessionEventSeq: turn * 5 });
  const old = { ...row('old', 1), content: '旧正文', status: 'complete' };
  const markers = [1, 2].map(turn => ({ kind: 'turn-process', key: `turn-${turn}`, location: { kind: 'turn', turn: { turn } } }));
  const renderRoleplaySlot = vi.fn((name, owner, options) => name === 'eleckoi.roleplay.chat'
    ? markers.map(node => <React.Fragment key={node.key}>{owner.renderChatNode({ node })}</React.Fragment>)
    : options?.fallback);
  const initialRegenerate = vi.fn(async () => false), latestRegenerate = vi.fn(async () => false);
  const render = (content, onRegenerate) => act(() => root.render(<WithOfficialMarkdown>
    <ChatPanel hasActiveChat hasCharacters conversationId="synthetic-chat" runtimeSessionId="synthetic-runtime" persona={persona}
      renderRoleplaySlot={renderRoleplaySlot} renderConversationContent={renderNativeConversationContent} scrollRef={scrollRef}
      messages={[old, { ...row('live', 2), content, pending: true, status: 'streaming' }]} input="" isSending chatDisplay={chatDisplay}
      onEditMessage={async () => true} onBranchMessage={async () => false} onRegenerate={onRegenerate} />
    </WithOfficialMarkdown>));
  try {
    await render('生', initialRegenerate);
    const oldPluginCalls = () => renderRoleplaySlot.mock.calls.filter(([name, owner]) =>
      name === 'eleckoi.roleplay.message.after' && owner.productMessageId === old.id);
    expect(oldPluginCalls()).toHaveLength(1);
    for (const content of ['生成', '生成中', '生成中文字']) await render(content, latestRegenerate);
    expect(node.textContent).toContain('生成中文字');
    expect(oldPluginCalls()).toHaveLength(1);
    await act(() => node.querySelector('.agent-message-footer button[aria-label="重新生成"]').click());
    expect(latestRegenerate).toHaveBeenCalledExactlyOnceWith({ targetMessageId: old.id });
    expect(initialRegenerate).not.toHaveBeenCalled();
  } finally { await act(() => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it('updates official Chat seats by node through a long stream and refreshes a specific historical display', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const session = 'synthetic-runtime', conversationId = 'synthetic-chat';
  const turns = Array.from({ length: 65 }, (_, index) => index + 1);
  const liveTurn = turns.at(-1);
  const entries = turns.map(turn => ({ kind: 'node', key: `turn-${turn}` }));
  const nodes = new Map(entries.map(({ key }, index) => [key, turnNode(key, turns[index], index === turns.length - 1 ? 'open' : 'closed')]));
  const fixture = chatFixture(session);
  fixture.update({ nodes, order: entries.map(entry => entry.key) });
  const subscribe = listener => { fixture.listeners.add(listener); return () => fixture.listeners.delete(listener); };
  const useChatNode = (key, select = value => value) => useSyncExternalStore(subscribe, () => select(fixture.state.nodes.get(key)));
  const nativeProps = { ...fixture.props, entries, pendingInputs: [], lastInputTurn: liveTurn,
    useChatNode, useChatNodeBottom: () => false, useGroupAction: () => React.useRef(null), useGroupHeaderAction: () => {},
    renderFactorySlot: () => null };
  const oldNativeRenders = vi.fn(), oldProductRenders = vi.fn(), headerRenders = vi.fn();
  function Transcript({ before, renderChatNode }) {
    const renderSlot = React.useCallback((name, owner, options) => {
      if (name !== 'conversation.chat.node') return options?.fallback ?? null;
      if (owner.node.key !== `turn-${liveTurn}`) oldNativeRenders(owner.node.key);
      return renderChatNode(owner, () => options?.fallback) ?? options?.fallback ?? null;
    }, [renderChatNode]);
    return <>{before}<ChatFlow {...nativeProps} renderSlot={renderSlot} /></>;
  }
  const renderRoleplaySlot = (name, owner, options) => {
    if (name === 'eleckoi.roleplay.chat') return <Transcript {...owner} />;
    if (name === 'eleckoi.roleplay.conversation.header.corner') headerRenders();
    if (name === 'eleckoi.roleplay.message.after' && owner.productMessageId !== `reply-${liveTurn}`) oldProductRenders(owner.productMessageId);
    return options?.fallback ?? null;
  };
  const row = (turn, content) => ({ id: `reply-${turn}`, dshTurn: turn, role: 'assistant', conversationId,
    runtimeSessionId: session, renderKey: `dsh-reply-${session}-${turn}`, sessionEventSeq: turn * 10,
    pending: turn === liveTurn, status: turn === liveTurn ? 'streaming' : 'complete', content });
  const history = turns.slice(0, -1).map(turn => row(turn, `第 ${turn} 楼的旧正文`));
  const prop = { conversationId, runtimeSessionId: session, hasActiveChat: true, hasCharacters: true,
    renderRoleplaySlot, renderConversationContent: renderNativeConversationContent, scrollRef: { current: null },
    persona: {}, input: '', isSending: true, chatDisplay: DEFAULT_CHAT_DISPLAY_PREFERENCES };
  const render = (messages, title = '原角色名') => root.render(<WithOfficialMarkdown><ChatPanel {...prop} currentTitle={title} messages={messages} /></WithOfficialMarkdown>);
  try {
    await act(() => render([...history, row(liveTurn, '开始')]));
    const firstSeat = node.querySelector('[data-chat-node-key="turn-1"]');
    const firstArticle = firstSeat?.querySelector('article');
    expect(firstArticle).toBeTruthy();
    expect(oldNativeRenders).toHaveBeenCalledTimes(64);
    expect(oldProductRenders).toHaveBeenCalledTimes(64);
    expect(headerRenders).toHaveBeenCalledTimes(1);
    const activeTab = node.querySelector('.chat-header [role="tab"][aria-selected="true"]');
    activeTab.focus();
    oldNativeRenders.mockClear(); oldProductRenders.mockClear(); headerRenders.mockClear();
    for (let count = 1; count <= 100; count++) {
      await act(() => {
        const key = `turn-${liveTurn}`;
        nodes.set(key, { ...nodes.get(key), data: { turn: liveTurn, revision: count } });
        fixture.update({});
        render([...history, row(liveTurn, `流式片段 ${count}`)]);
      });
      expect(node.querySelector(`[data-chat-node-key="turn-${liveTurn}"]`).textContent).toContain(`流式片段 ${count}`);
    }
    expect(oldNativeRenders).not.toHaveBeenCalled();
    expect(oldProductRenders).not.toHaveBeenCalled();
    expect(headerRenders).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(activeTab);
    expect(firstSeat.querySelector('article')).toBe(firstArticle);
    await act(() => render([{ ...history[0], displayContent: '正则更新后的旧正文' }, ...history.slice(1), row(liveTurn, '流式片段 100')]));
    expect(firstArticle.textContent).toContain('正则更新后的旧正文');
    expect(oldNativeRenders).not.toHaveBeenCalled();
    expect(oldProductRenders).toHaveBeenCalledExactlyOnceWith('reply-1');
    expect(headerRenders).not.toHaveBeenCalled();
    await act(() => render([...history, row(liveTurn, '流式片段 100')], '更新的角色名'));
    expect(node.querySelector('.chat-header h1').textContent).toBe('更新的角色名');
    expect(headerRenders).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(activeTab);
  } finally { await act(() => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});

it.each([
  { name: 'conversation switching', switching: true, ids: ['synthetic-first', 'synthetic-other', 'synthetic-first'] },
  { name: 'same-chat regeneration', switching: false, ids: ['synthetic-first', 'synthetic-first', 'synthetic-first'] },
])('keeps the conversation visible during $name and releases replaced references', async ({ switching, ids }) => {
  const source = readFileSync(resolve('packages/client/features/dsh-client-roleplay/src/client.js'), 'utf8');
  let registration, RoleplayView;
  runInNewContext(source, { window: { __ModuleLoader__: { load: value => { registration = value; } } } });
  registration.factory(name => { if (name === 'react') return React; throw new Error(name); }).apply({ slots: {
    inject: (name, register) => { if (name === 'eleckoi.roleplay') register(); },
    register: (_options, component) => { RoleplayView = component; },
  } });
  const context = createContext(null);
  const SessionProvider = ({ session, children }) => <context.Provider value={session}>{children}</context.Provider>;
  const Input = () => <textarea key={useContext(context).sessionId} aria-label="输入消息" />;
  const ProductView = ({ renderRoleplaySlot }) => <main>{renderRoleplaySlot?.('composer')}</main>;
  const renderSlot = vi.fn((_name, { matched }) => <matched.component {...matched.props} renderRoleplaySlot={() => <Input />} />);
  let reference = { sessionId: 'synthetic-first', binding: {} };
  const owned = [];
  const sessions = { retain: id => {
    const value = { sessionId: id, binding: reference.binding, release: vi.fn() };
    owned.push(value); return value;
  } };
  const listeners = new Set();
  let details = {};
  const conversations = { subscribeDetails: listener => {
    listeners.add(listener); return () => listeners.delete(listener);
  }, getDetailsSnapshot: () => details,
    getSessionReference: id => id === reference?.sessionId ? reference : null };
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    let previous;
    for (const id of ids) {
      if (previous) {
        reference = null;
        const unavailable = { ...conversations, getSessionReference: () => null };
        await act(() => root.render(<RoleplayView conversations={unavailable} sessions={sessions} SessionProvider={SessionProvider} renderSlot={renderSlot}
          matched={{ component: ProductView, props: { conversationId: previous, runtimeSessionId: switching ? '' : previous, isSwitchingChat: switching } }} />));
        expect(container.querySelector('textarea[aria-label="输入消息"]')).not.toBeNull();
        expect(owned.at(-1).release).not.toHaveBeenCalled();
      }
      reference = { sessionId: id, binding: {} };
      await act(() => root.render(<RoleplayView conversations={conversations} sessions={sessions} SessionProvider={SessionProvider} renderSlot={renderSlot}
        matched={{ component: ProductView, props: { conversationId: id, runtimeSessionId: id } }} />));
      const input = container.querySelector('textarea[aria-label="输入消息"]');
      expect(input).not.toBeNull();
      const renderedAfterHandoff = renderSlot.mock.calls.length;
      for (const content of ['合成', '合成正文', '合成正文片段']) {
        await act(() => {
          details = { details: { messages: [{ content }] } };
          listeners.forEach(listener => listener());
        });
        expect(renderSlot).toHaveBeenCalledTimes(renderedAfterHandoff);
        expect(container.querySelector('textarea[aria-label="输入消息"]')).toBe(input);
      }
      if (!switching) {
        const old = owned.at(-1);
        await act(() => {
          reference = { sessionId: id, binding: {} };
          listeners.forEach(listener => listener());
        });
        expect(old.release).toHaveBeenCalledOnce();
        expect(owned.at(-1).binding).toBe(reference.binding);
        expect(container.querySelector('textarea[aria-label="输入消息"]')).toBe(input);
      }
      for (const old of owned.slice(0, -1)) expect(old.release).toHaveBeenCalledOnce();
      previous = id;
    }
    reference = null;
    await act(() => root.render(<RoleplayView conversations={{ ...conversations, getSessionReference: () => null }} sessions={sessions}
      SessionProvider={SessionProvider} renderSlot={renderSlot}
      matched={{ component: ProductView, props: { conversationId: '', runtimeSessionId: '' } }} />));
    expect(container.querySelector('textarea[aria-label="输入消息"]')).toBeNull();
    for (const reference of owned) expect(reference.release).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount()); container.remove();
    vi.unstubAllGlobals();
    for (const reference of owned) expect(reference.release).toHaveBeenCalledOnce();
  }
});
