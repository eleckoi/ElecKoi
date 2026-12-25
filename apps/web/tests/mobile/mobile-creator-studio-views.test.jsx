// @vitest-environment jsdom
import React, { act, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { MobileCreatorStudioConversation } from '../../src/mobile/MobileCreatorStudioConversation.jsx';
import { CreatorStudioConversation } from '../../src/modules/creatorStudio/components/CreatorStudioConversation.jsx';
import { renderNativeConversationContent } from '../helpers/NativeConversationPresentation.jsx';

vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
let root, node, header;
afterEach(async () => { if (root) await act(() => root.unmount()); node?.remove(); header?.remove(); });
async function mount(initialView = 'chat', Component = MobileCreatorStudioConversation, blank = false, withMenu = false) {
  let store = { view: initialView, viewRequest: null };
  const listeners = new Set(), snapshot = () => store, subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  const openView = vi.fn((view, focus) => { store = { view, viewRequest: { view, focus } }; listeners.forEach(listener => listener()); });
  const completeViewRequest = vi.fn(), inspectCall = vi.fn();
  let tabs = [{ id: 'chat', label: '对话' }, { id: 'trajectory', label: '轨迹' }];
  let unpinned = [];
  const pinSnapshot = () => unpinned;
  const tabSnapshot = () => tabs;
  const model = { readDefaultModel: vi.fn(async () => null), refresh: vi.fn(async () => {}), selectModel: vi.fn(), regenerate: vi.fn(), startWorkspace: vi.fn(async () => {}),
    getSnapshot: () => ({ active: { sessionId: 'synthetic-studio-session' } }),
    messages: vi.fn(async () => []), deleteMessagesFrom: vi.fn(async () => {}) };
  let session = { running: false, blank }, editing = false;
  const sessionSnapshot = () => session;
  const useSession = (select, equal = Object.is) => {
    const previous = useRef();
    return useSyncExternalStore(subscribe, () => {
      const next = select(sessionSnapshot());
      if (!equal(previous.current, next)) previous.current = next;
      return previous.current;
    });
  };
  const presetsSnapshot = { catalog: { activePresetIds: { creator: 'synthetic-creator-a' }, presets: [
    { id: 'synthetic-creator-a', name: '合成创作甲', purpose: 'creator', profile: {} }, { id: 'synthetic-creator-b', name: '合成创作乙', purpose: 'creator' },
    { id: 'synthetic-roleplay', name: '合成扮演', purpose: 'roleplay' },
  ] } };
  const presets = { subscribe: () => () => {}, getSnapshot: () => presetsSnapshot, setActive: vi.fn(async () => {}) };
  const models = { subscribe: () => () => {}, getSnapshot: () => modelsSnapshot }, modelsSnapshot = { configs: [] };
  const renderSlot = vi.fn((name, owner, options) => name === 'eleckoi.creator-studio.view'
    ? <div data-slot={name} data-view={options.only}>合成 {options.only}</div>
    : name === 'eleckoi.creator-studio.composer.bar' ? <>{withMenu && owner.leadingAccessory}<input data-composer-input="" aria-label="合成输入" /></> : null);
  header = document.createElement('header'); document.body.append(header);
  const headerTarget = document.createElement('span'), cornerTarget = document.createElement('span');
  header.append(headerTarget, cornerTarget);
  const renderHeaderSlot = vi.fn((name, owner) => name.endsWith('.corner') ? <button data-sidebar-right-expand="" aria-label="展开右侧栏">侧栏</button>
    : name.endsWith('.views.actions') ? <><button role="menuitem" onClick={() => { owner.onOpen('synthetic-gallery'); owner.onDismiss(); }}>浏览更多插件</button><button role="menuitem">创建你的插件</button></>
    : name.endsWith('.actions') ? <span data-studio-preset="">合成创作预设</span>
    : name.endsWith('.utilities') ? <button data-session-panel-toggle="">会话面板</button> : null);
  const props = { sessionId: 'synthetic-studio-session', headerTarget, cornerTarget, model, models, onError: vi.fn(),
    useSession, useInput: select => select({}), useSessionStatus: select => select(new Map()),
    useWorkspaces: select => select({ phase: 'ready', items: [{ workspaceId: 'synthetic-workspace', title: '合成工作区', sessionIds: ['synthetic-studio-session'] }] }),
    useProjection: () => null, useInspectCall: select => select(inspectCall), useStore: select => select(useSyncExternalStore(subscribe, snapshot)),
    useConversationViews: select => select(useSyncExternalStore(subscribe, tabSnapshot)),
    useEntryPins: select => select(useSyncExternalStore(subscribe, pinSnapshot)), useEntryActions: select => select(true), setPinned: vi.fn(),
    actions: { completeViewRequest }, openView, selectView: id => openView(id),
    renderHeaderSlot,
    renderFactorySlot: (_name, owner) => renderNativeConversationContent(owner.presentation),
    renderSlot, renderSlotChain: (_name, _owner, options) => options.fallback };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const pushRoute = vi.fn();
  const render = () => root.render(<MainPageContext.Provider value={{ models, presets, pushRoute, registerBackHandler: () => () => {} }}><Component {...props} editing={editing} /></MainPageContext.Provider>);
  await act(render);
  return { openView, completeViewRequest, inspectCall, model, presets, pushRoute, renderSlot, renderHeaderSlot, headerTarget, cornerTarget, getStore: snapshot,
    publishSession(fields) { session = { ...session, ...fields }; listeners.forEach(listener => listener()); },
    setPhase(blank, nextEditing = false) { session = { ...session, blank }; editing = nextEditing; render(); },
    publishTabs(next) { tabs = next; listeners.forEach(listener => listener()); }, getTabs: tabSnapshot,
    unpin(id) { unpinned = [...unpinned, id]; listeners.forEach(listener => listener()); } };
}
it.each([MobileCreatorStudioConversation, CreatorStudioConversation])('ignores equivalent Session publications while streaming in $name', async Component => {
  const f = await mount('chat', Component, false, true);
  await act(() => f.publishSession({ running: true }));
  const composerRenders = () => f.renderSlot.mock.calls.filter(([name]) => name === 'eleckoi.creator-studio.composer.bar');
  const before = composerRenders().length;
  expect(composerRenders().at(-1)[1].leadingAccessory.props.isSending).toBe(true);
  for (let index = 0; index < 8; index++) await act(() => f.publishSession({}));
  expect(composerRenders()).toHaveLength(before);
  await act(() => f.publishSession({ running: false }));
  expect(composerRenders().at(-1)[1].leadingAccessory.props.isSending).toBe(false);
});
it.each([MobileCreatorStudioConversation, CreatorStudioConversation])('opens Studio deletion on the latest messages and reuses rows while selecting in $name', async Component => {
  const { model, publishSession } = await mount('chat', Component, false, true);
  let previewReads = 0;
  const history = Array.from({ length: 250 }, (_, index) => ({
    eventSeq: 10 + index * 3,
    role: index % 2 === 0 ? 'user' : 'assistant',
    get text() { previewReads++; return `合成消息 ${index + 1}`; },
  }));
  let resolveHistory;
  model.messages.mockReturnValueOnce(new Promise(resolve => { resolveHistory = resolve; }));
  await act(() => node.querySelector('[aria-label="工作室菜单"]').click());
  await act(() => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === '删除消息').click());
  const dialog = document.querySelector('[role="dialog"][aria-label="删除消息"]');
  const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent === '删除');
  expect(dialog.querySelector('[role="status"]').textContent).toBe('正在加载…');
  expect(confirm.disabled).toBe(true);
  await act(() => resolveHistory(history));

  const rows = dialog.querySelectorAll('.creator-studio-delete-list label');
  const newest = rows[0].querySelector('input'), previous = rows[1].querySelector('input');
  expect(rows).toHaveLength(history.length);
  expect(rows[0].textContent).toBe('合成消息 250');
  expect(rows[249].textContent).toBe('合成消息 1');
  expect(dialog.querySelector('input:checked')).toBeNull();
  expect(confirm.disabled).toBe(true);
  expect(previewReads).toBe(history.length);

  await act(() => previous.click());
  await act(() => newest.click());
  expect(previous.checked).toBe(false);
  expect(newest.checked).toBe(true);
  expect(confirm.disabled).toBe(false);
  expect(previewReads).toBe(history.length);
  await act(() => publishSession({ running: true }));
  expect(confirm.disabled).toBe(true);
  await act(() => publishSession({ running: false }));

  model.deleteMessagesFrom.mockRejectedValueOnce(new Error('合成删除失败'));
  await act(() => confirm.click());
  expect(dialog.querySelector('[role="alert"]').textContent).toContain('合成删除失败');
  expect(newest.checked).toBe(true);
  expect(confirm.disabled).toBe(false);
  await act(() => confirm.click());
  expect(model.deleteMessagesFrom.mock.calls).toEqual([[757, 'assistant'], [757, 'assistant']]);
  expect(model.messages).toHaveBeenCalledOnce();
  expect(previewReads).toBe(history.length);
  expect(dialog.isConnected).toBe(false);
});
it.each(['android', 'desktop', 'web'])('gates the workspace file menu on the %s platform', async kind => {
  const previous = globalThis.__ELECKOI_CLIENT_PLATFORM__;
  globalThis.__ELECKOI_CLIENT_PLATFORM__ = { kind };
  try {
    const f = await mount('chat', MobileCreatorStudioConversation, false, true);
    await act(() => node.querySelector('[aria-label="工作室菜单"]').click());
    await act(() => document.querySelector('.composer-menu-next').click());
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(button => button.textContent === '工作区文件');
    if (kind === 'android') {
      expect(item).toBeTruthy();
      await act(() => item.click());
      expect(f.pushRoute).toHaveBeenCalledWith({ kind: 'creator-workspace-files', sessionId: 'synthetic-studio-session' });
    } else {
      expect(item).toBeUndefined();
      expect(f.pushRoute).not.toHaveBeenCalled();
    }
  } finally { globalThis.__ELECKOI_CLIENT_PLATFORM__ = previous; }
});
async function select(label) { await act(() => [...node.querySelectorAll('[role=tab]')].find(button => button.textContent === label).click()); }
it('shows the mobile welcome design with shared workspace and creator preset actions, preserving the input through the first turn', async () => {
  const f = await mount('chat', MobileCreatorStudioConversation, true), input = node.querySelector('[data-composer-input]');
  input.value = '未发送的合成草稿';
  expect(node.querySelector('.creator-studio-hero-headline').textContent).toBe('人，你会想念我吗？');
  expect(node.querySelector('.creator-studio-hero-mascot')).not.toBeNull();
  expect(node.querySelector('[role=tablist]')).toBeNull(); expect(f.headerTarget.textContent).toBe('');
  expect(node.querySelector('[aria-label="选择工作区"]').textContent).toBe('合成工作区');
  await act(() => node.querySelector('[aria-label="选择创作预设"]').click());
  expect(document.body.textContent).not.toContain('合成扮演');
  await act(() => [...document.querySelectorAll('[role=menuitem]')].find(item => item.textContent.includes('合成创作乙')).click());
  expect(f.presets.setActive).toHaveBeenCalledWith('synthetic-creator-b');
  const workspaceOwner = f.renderSlot.mock.calls.filter(([name]) => name === 'eleckoi.creator-studio.hero.workspace').at(-1)[1];
  await act(() => workspaceOwner.onPick('synthetic-workspace-next'));
  expect(f.model.startWorkspace).toHaveBeenCalledWith('synthetic-workspace-next');
  await act(() => f.setPhase(false));
  expect(node.querySelector('.creator-studio-hero-headline')).toBeNull(); expect(node.querySelector('[role=tablist]')).not.toBeNull();
  expect(f.headerTarget.textContent).toBe('合成创作预设'); expect(node.querySelector('[data-composer-input]')).toBe(input); expect(input.value).toBe('未发送的合成草稿');
});
it.each([false, true])('keeps the mobile conversation docked through a temporary empty regeneration and settles to blank=%s', async finalBlank => {
  const f = await mount(), input = node.querySelector('[data-composer-input]');
  await act(() => f.setPhase(true, true));
  expect(node.querySelector('.creator-studio-hero-headline')).toBeNull(); expect(node.querySelector('[role=tablist]')).not.toBeNull();
  expect(f.renderSlot.mock.calls.filter(([name]) => name === 'eleckoi.creator-studio.composer.bar').at(-1)[1].variant).toBe('composer');
  await act(() => f.setPhase(finalBlank));
  expect(!!node.querySelector('.creator-studio-hero-headline')).toBe(finalBlank); expect(node.querySelector('[data-composer-input]')).toBe(input);
});
it('switches the shared Studio view while keeping the same composer and official inspection focus', async () => {
  const f = await mount(), input = node.querySelector('[data-composer-input]'); input.value = '合成草稿';
  expect([...node.querySelectorAll('[role=tab]')].map(button => button.textContent)).toEqual(['对话', '轨迹']);
  await select('轨迹');
  expect(f.openView).toHaveBeenLastCalledWith('trajectory');
  expect(node.querySelector('.creator-studio-trajectory [data-view]').dataset.view).toBe('trajectory');
  expect(node.querySelector('.creator-studio-native-detail')).toBeNull();
  expect(node.querySelector('[data-composer-input]')).toBe(input); expect(input.value).toBe('合成草稿');
  const owner = f.renderSlot.mock.calls.filter(call => call[0] === 'eleckoi.creator-studio.view').at(-1)[1];
  expect(owner).toMatchObject({ inspectCall: f.inspectCall, viewRequest: f.getStore().viewRequest, completeViewRequest: f.completeViewRequest, openView: f.openView });
  await act(() => f.openView('trajectory', 'synthetic-focus'));
  const focused = f.renderSlot.mock.calls.filter(call => call[0] === 'eleckoi.creator-studio.view').at(-1)[1];
  expect(focused.viewRequest).toEqual({ view: 'trajectory', focus: 'synthetic-focus' });
  await select('对话');
  expect(node.querySelector('[data-conversation-scroll] [data-view]').dataset.view).toBe('chat');
  expect(node.querySelector('[data-composer-input]')).toBe(input); expect(input.value).toBe('合成草稿');
  expect(f.model.selectModel).not.toHaveBeenCalled(); expect(f.model.regenerate).not.toHaveBeenCalled(); expect(f.model.refresh).toHaveBeenCalledOnce();
});
it.each([MobileCreatorStudioConversation, CreatorStudioConversation])('follows plugin view registration, restore and unload with the same composer in $name', async Component => {
  const f = await mount('synthetic-gallery', Component), input = node.querySelector('[data-composer-input]');
  input.value = '保留草稿';
  expect(document.querySelector('[data-sidebar-right-expand]')).toBeTruthy();
  await act(() => f.publishTabs([...f.getTabs(), { id: 'synthetic-gallery', label: '插件画廊' }]));
  expect(node.querySelector('[role=tab][aria-selected=true]').textContent).toBe('插件画廊');
  expect(node.querySelector('[data-view]').dataset.view).toBe('synthetic-gallery');
  expect(document.querySelector('[role=dialog]')).toBeNull();
  await select('对话'); await select('插件画廊');
  expect(f.openView).toHaveBeenLastCalledWith('synthetic-gallery');
  await act(() => f.publishTabs(f.getTabs().filter(tab => tab.id !== 'synthetic-gallery')));
  expect(node.querySelector('[role=tab][aria-selected=true]').textContent).toBe('对话');
  expect(node.querySelector('[data-view]').dataset.view).toBe('chat');
  expect(node.querySelector('[data-composer-input]')).toBe(input); expect(input.value).toBe('保留草稿');
});
it('restores and follows the official trajectory view without opening a details dialog', async () => {
  const f = await mount('trajectory');
  expect(node.querySelector('[role=tab][aria-selected=true]').textContent).toBe('轨迹');
  expect(node.querySelector('.creator-studio-native-detail')).toBeNull();
  await act(() => f.openView('chat'));
  expect(node.querySelector('[role=tab][aria-selected=true]').textContent).toBe('对话');
  expect(node.querySelector('[data-conversation-scroll] [data-view]').dataset.view).toBe('chat');
});
it('keeps preset and rightbar in the top header and uses the view menu for official plugin entries', async () => {
  const f = await mount();
  expect(f.headerTarget.textContent).toBe('合成创作预设');
  expect(f.cornerTarget.querySelector('[data-sidebar-right-expand]')).toBeTruthy();
  expect(node.querySelector('.creator-studio-view-header').textContent).toBe('对话轨迹');
  expect(f.cornerTarget.querySelector('[data-session-panel-toggle]')).toBeTruthy();
  await act(() => f.publishTabs([...f.getTabs(), { id: 'synthetic-gallery', label: '插件画廊' }]));
  await act(() => f.unpin('synthetic-gallery'));
  expect([...node.querySelectorAll('[role=tab]')].map(el => el.textContent)).toEqual(['对话', '轨迹']);
  await act(() => node.querySelector('[aria-label="更多插件"]').click());
  expect(document.body.textContent).toContain('创建你的插件');
  const owner = f.renderHeaderSlot.mock.calls.filter(([name]) => name.endsWith('.views.actions')).at(-1)[1];
  expect(owner.entries).toEqual([{ id: 'synthetic-gallery', label: '插件画廊', active: false, pinned: false }]);
  await act(() => [...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent === '浏览更多插件').click());
  expect(f.openView).toHaveBeenLastCalledWith('synthetic-gallery');
  expect(node.querySelector('[data-view]').dataset.view).toBe('synthetic-gallery');
  expect(document.querySelector('[role=menuitem]')).toBeNull();
});
