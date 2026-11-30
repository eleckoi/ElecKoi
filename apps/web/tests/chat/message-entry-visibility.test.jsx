// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { MobileMessagesPage } from '../../src/mobile/MobileMessagesPage.jsx';
import { MessagesPage } from '../../../../packages/client/features/dsh-client-conversations/src/page.jsx';
import { HistoryModal } from '../../src/modules/chat/components/HistoryModal.jsx';
import { useChatSessions } from '../../src/modules/chat/hooks/useChatSessions.js';
import { DisplayPreferencesProvider } from '../../src/modules/settings/index.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.eleckoiMobile;
  delete document.documentElement.dataset.eleckoiBrowser;
});

it.each(['compat', 'standard', 'pc'])('keeps the role entry visible when reentering or changing history on %s', async (platform) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
    return this.matches('.mobile-message-list, .conversation-scroll') ? 640 : 82;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(390);
  if (platform !== 'pc') {
    document.documentElement.dataset.eleckoiMobile = 'true';
    document.documentElement.dataset.eleckoiBrowser = platform;
  }

  const character = { id: 'role-a', name: '合成角色甲' };
  const record = (id, preview, date) => ({ id, title: preview, preview, updatedAt: date,
    metadata: { characterId: character.id, characterName: character.name } });
  const old = record('old-chat', '合成旧会话摘要', '2026-11-01');
  const fresh = record('new-chat', '合成新会话摘要', '2026-11-25');
  const details = conversation => ({ conversation, metadata: conversation.metadata,
    messages: [{ id: `${conversation.id}-reply`, conversationId: conversation.id, role: 'assistant',
      content: conversation === old ? '合成旧会话正文' : '合成新会话正文', sequence: 1 }], hasMore: false });
  let catalog = { status: 'ready', items: [old], error: '' };
  let settings = { ui: { hidden_message_character_ids: [character.id, 'other-role'] } };
  let snapshot = { details: { id: '', status: 'idle' }, stream: { status: 'idle' } };
  const listeners = { catalog: new Set(), settings: new Set(), chat: new Set() };
  const subscribe = key => listener => { listeners[key].add(listener); return () => listeners[key].delete(listener); };
  const publish = key => listeners[key].forEach(listener => listener());
  const open = (conversation) => {
    const next = details(conversation);
    snapshot = { details: { id: conversation.id, status: 'ready', details: next }, stream: { id: conversation.id, status: 'idle' } };
    publish('chat');
    return next;
  };
  const preferredSessions = new Map();
  const conversations = {
    preferredSessions, rememberSession: (roleId, id) => preferredSessions.set(roleId, id),
    getSnapshot: () => catalog, subscribe: subscribe('catalog'), getChatSnapshot: () => snapshot,
    getDetailsSnapshot: () => snapshot.details, subscribeChat: subscribe('chat'), refresh: async () => catalog.items,
    readSelection: async () => ({ active_conversation_id: old.id }), saveSelection: async () => {},
    readModelSelection: async () => ({ provider: 'synthetic', model: 'synthetic' }),
    open: async (id) => open(catalog.items.find(item => item.id === id)),
    create: async () => { catalog = { ...catalog, items: [fresh, old] }; publish('catalog'); return open(fresh); },
    send: vi.fn(async ({ conversationId }) => ({ details: details(catalog.items.find(item => item.id === conversationId)) })),
    invalidateDetails: () => {},
  };
  const preferences = {
    getSnapshot: () => settings, subscribe: subscribe('settings'),
    updateUi: async (update) => { settings = { ui: update(settings.ui) }; publish('settings'); },
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host), noop = () => {}, characters = { items: [character] }, scrollPositions = new Map();
  let chat;
  function App() {
    chat = useChatSessions({ conversations, characters, modelConfigs: [{ id: 'synthetic', model: 'synthetic' }],
      setStatus: noop, setActiveSectionState: noop });
    return <MainPageContext.Provider value={{ chat: { ...chat, characters }, route: { kind: 'root' }, appearance: {}, scrollPositions,
      renderLayout: ({ sidePanel }) => sidePanel }}>
      {platform === 'pc' ? <MessagesPage /> : <MobileMessagesPage />}
      <HistoryModal open={chat.historyOpen} sessions={chat.sessions} sessionId={chat.sessionId} chatCharacter={chat.chatCharacter}
        onClose={chat.closeHistory} onLoadChat={chat.loadChat} />
    </MainPageContext.Provider>;
  }
  const visible = () => chat.filteredSessions.map(item => item.id);
  try {
    await act(async () => root.render(<DisplayPreferencesProvider model={preferences}><App /></DisplayPreferencesProvider>));
    await act(async () => chat.loadSessions());
    expect(chat.sessionId).toBe(old.id);
    expect(visible()).toEqual([]);

    await act(async () => chat.openCharacterChat(character));
    expect(visible()).toEqual([old.id]);
    expect(settings.ui.hidden_message_character_ids).toEqual(['other-role']);

    const clickButton = async text => act(async () => {
      [...document.querySelectorAll('button')].find(button => button.textContent === text).click();
    });
    if (platform === 'pc') {
      await act(async () => host.querySelector('.conversation-item').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
      await clickButton('从消息列表中删除');
    } else {
      await act(async () => host.querySelector('.mobile-message-menu').click());
      await clickButton('隐藏会话入口');
      await clickButton('删除入口');
    }
    expect(visible()).toEqual([]);
    expect(settings.ui.hidden_message_character_ids).toEqual([character.id, 'other-role']);
    await act(async () => chat.createChat());
    expect(visible()).toEqual([fresh.id]);

    await act(async () => chat.openHistory());
    const oldChoice = [...document.querySelectorAll('.history-item-main')].find(button => button.textContent.includes(old.title));
    expect(oldChoice).toBeTruthy();
    await act(async () => oldChoice.click());
    expect(visible()).toEqual([old.id]);
    expect(chat.messages.map(message => message.content)).toEqual(['合成旧会话正文']);
    expect(chat.sessions.map(item => item.id)).toEqual([fresh.id, old.id]);
    expect(host.textContent).toContain(old.preview);

    await act(async () => chat.hideCharacterEntry(character.id));
    await act(async () => chat.sendMessage(null, '继续聊天'));
    expect(conversations.send).toHaveBeenCalledOnce();
    expect(visible()).toEqual([old.id]);
    expect(settings.ui.hidden_message_character_ids).toEqual(['other-role']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
