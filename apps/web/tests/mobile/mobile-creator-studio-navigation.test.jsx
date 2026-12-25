// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { MobileCreatorStudioPage } from '../../src/mobile/MobileCreatorStudioPage.jsx';
import { CreatorStudioPage } from '../../../../packages/client/features/dsh-client-creator-studio/src/page.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.React = React;
const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
async function mount(selectedCharacter = false, characterExists = selectedCharacter, options = {}) {
  const current = { sessionId: 'synthetic-current', characterId: selectedCharacter ? 'synthetic-character' : '', presetId: 'synthetic-creator' };
  let snapshot = { status: 'ready', active: current, reference: {}, error: '', items: [
    { ...current, title: '合成对话', updatedAt: Date.now(), pinned: false, pinIndex: -1 },
  ], ...options.snapshot };
  const listeners = new Set();
  const model = {
    getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    publish: patch => { snapshot = { ...snapshot, ...patch }; listeners.forEach(listener => listener()); },
    restoreRecent: vi.fn(async () => current), refresh: vi.fn(async () => snapshot.items), release: vi.fn(),
    create: vi.fn(async () => current), open: vi.fn(async () => current),
    pin: vi.fn(async id => { snapshot = { ...snapshot, items: snapshot.items.map(item => item.sessionId === id ? { ...item, pinned: true, pinIndex: 0 } : item) }; listeners.forEach(listener => listener()); }),
    rename: vi.fn(async () => {}), delete: vi.fn(async () => {}), search: vi.fn(async () => ({ items: [], hasMore: false })),
    listWorkspaceFiles: vi.fn(async (_sessionId, path) => ({ name: '合成工作区', entries: path.length ? [
      { name: 'notes.md', address: 'dsh-resource://file/session/synthetic-current/scripts/notes.md', kind: 'file', version: 'file-1', bytes: 12, modifiedAt: 0 },
    ] : [{ name: 'scripts', kind: 'directory', version: 'dir-1', bytes: 0, modifiedAt: 0 }] })),
  };
  const characterSnapshot = { collection: { items: characterExists ? [{ id: 'synthetic-character', name: '合成角色', avatar: '' }] : [], groups: [] }, status: 'ready', error: '' };
  const drawerSnapshot = { shown: false };
  const view = { navigation: { sidebar: { subscribe: () => () => {}, getSnapshot: () => drawerSnapshot }, closeSidebar: vi.fn() }, openWorkspaceDrawer: vi.fn(), creatorStudio: { sessions: model }, characters: { subscribe: () => () => {}, getSnapshot: () => characterSnapshot },
    renderCreatorStudioConversation: vi.fn(() => <div>合成会话内容</div>), renderLayout: ({ mainPanel }) => mainPanel,
    route: options.route, rightbar: { openWorkspaceResource: vi.fn() },
    goBack: vi.fn(), registerBackHandler: vi.fn(() => () => {}) };
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const Page = options.Page || MobileCreatorStudioPage;
  await act(async () => root.render(<MainPageContext.Provider value={view}><Page /></MainPageContext.Provider>));
  cleanups.push(async () => { await act(async () => root.unmount()); node.remove(); });
  const click = async label => { const button = [...node.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.trim() === label); expect(button, label).toBeTruthy(); await act(async () => button.click()); };
  return { node, model, view, click };
}
describe('Android AI creator studio navigation', () => {
  it('keeps the conversation mounted and puts export in the long-press action bar', async () => {
    const f = await mount(false, false, { route: { kind: 'creator-workspace-files', sessionId: 'synthetic-current' } });
    expect(f.node.querySelector('.mobile-creator-studio-page').hidden).toBe(true);
    expect(f.node.querySelector('.mobile-creator-studio-page').textContent).toContain('合成会话内容');
    expect([...f.node.querySelectorAll('.wf .mobile-header-actions button')].map(item => item.getAttribute('aria-label'))).toEqual(['多选']);
    await f.click('scripts');
    await f.click('notes.md');
    expect(f.view.rightbar.openWorkspaceResource)
      .toHaveBeenCalledWith('synthetic-current', 'dsh-resource://file/session/synthetic-current/scripts/notes.md');
    vi.useFakeTimers();
    try {
      await act(() => {
        f.node.querySelector('.wf-row').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
        vi.advanceTimersByTime(480);
      });
      expect(f.node.querySelector('.wf-selection-header h1').textContent).toBe('已选择 1 项');
      expect([...f.node.querySelectorAll('.wf-bottom button')].map(item => item.textContent)).toEqual(['重命名', '复制', '移动', '删除', '导出']);
      const back = f.view.registerBackHandler.mock.calls.at(-1)[0];
      await act(() => expect(back()).toBe(true));
      expect(f.node.querySelector('.wf-bottom')).toBeNull();
      await act(() => expect(back()).toBe(true));
      expect(f.model.listWorkspaceFiles).toHaveBeenLastCalledWith('synthetic-current', [], expect.any(AbortSignal));
    } finally { vi.useRealTimers(); }
  });
  it('opens the official workspace drawer from the three-line menu button', async () => {
    const f = await mount(true);
    expect(f.node.querySelector('.creator-studio-target')).toBeNull();
    const menu = f.node.querySelector('[aria-label="工作室侧边栏"] svg');
    expect(menu.querySelector('path').getAttribute('d').match(/h13/g)).toHaveLength(3);
    await f.click('工作室侧边栏');
    expect(f.view.openWorkspaceDrawer).toHaveBeenCalledOnce();
    expect(f.node.querySelector('.creator-studio-sidebar')).toBeNull();
    const props = f.view.renderCreatorStudioConversation.mock.calls.at(-1)[0].props;
    await act(async () => props.onSelectCharacter());
    expect(document.querySelector('.creator-studio-character-picker')).toBeTruthy();
  });
  it('keeps history after Back and creation in the input menu instead of the header', async () => {
    const f = await mount();
    expect(f.model.restoreRecent).toHaveBeenCalledOnce();
    expect([...f.node.querySelectorAll('.mobile-header > button')].map(button => button.getAttribute('aria-label'))).toEqual(['返回', '工作室侧边栏']);
    const props = f.view.renderCreatorStudioConversation.mock.calls.at(-1)[0].props;
    expect(props.headerTarget).toBe(f.node.querySelector('.creator-studio-heading-preset'));
    expect(props.cornerTarget).toBe(f.node.querySelector('.creator-studio-heading-corner'));
    await act(async () => f.view.renderCreatorStudioConversation.mock.calls.at(-1)[0].props.onCreate());
    expect(f.node.querySelector('[aria-label="新建工作室对话"]')).toBeNull();
    expect(f.model.create).toHaveBeenCalledWith('');
  });
  it('keeps conversation creation available after the selected character was deleted', async () => {
    const f = await mount(true, false);
    expect(f.node.textContent).toContain('合成会话内容');
    await act(async () => f.view.renderCreatorStudioConversation.mock.calls.at(-1)[0].props.onCreate());
    expect(f.node.querySelector('[aria-label="新建工作室对话"]')).toBeNull();
    expect(f.model.create).toHaveBeenCalledWith('');
    const props = f.view.renderCreatorStudioConversation.mock.calls.at(-1)[0].props;
    await act(async () => props.onSelectCharacter());
    expect([...document.querySelectorAll('.creator-studio-character-picker button')].find(button => button.textContent === '不选择角色').getAttribute('aria-pressed')).toBe('true');
  });
});

describe.each([['desktop', CreatorStudioPage], ['android', MobileCreatorStudioPage]])('%s plugin creation destination', (_platform, Page) => {
  it('keeps the pending plugin draft initialization instead of restoring another Session', async () => {
    const f = await mount(false, false, { Page, snapshot: { status: 'loading', active: null, reference: null, items: [] } });
    expect(f.model.restoreRecent).not.toHaveBeenCalled();
    expect(f.view.renderCreatorStudioConversation).not.toHaveBeenCalled();
    await act(async () => f.model.publish({ status: 'ready', active: { sessionId: 'synthetic-plugin-session' }, reference: {} }));
    expect(f.node.textContent).toContain('合成会话内容');
    expect(f.model.restoreRecent).not.toHaveBeenCalled();
  });
  it('shows a failed initialization without automatically retrying or replacing its error', async () => {
    const f = await mount(false, false, { Page, snapshot: { status: 'error', active: null, reference: null,
      error: new Error('Synthetic plugin draft preparation failed') } });
    expect(f.node.textContent).toContain('Synthetic plugin draft preparation failed');
    expect(f.model.restoreRecent).not.toHaveBeenCalled();
    await f.click('重试');
    expect(f.model.restoreRecent).toHaveBeenCalledOnce();
  });
  it('still restores the recent Session on ordinary idle entry', async () => {
    const f = await mount(false, false, { Page, snapshot: { status: 'idle', active: null, reference: null } });
    expect(f.model.restoreRecent).toHaveBeenCalledOnce();
  });
});
