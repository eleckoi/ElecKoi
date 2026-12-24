// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MainPageContext } from '../../src/app/windows/MainPageContext.jsx';
import { CreatorStudioPage } from '../../../../packages/client/features/dsh-client-creator-studio/src/page.jsx';
import { PresetManagerWindow } from '../../src/app/windows/PresetManagerWindow.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.React = React;
const cleanups = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
function store(snapshot) {
  const listeners = new Set();
  return { getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    publish(next) { snapshot = next; listeners.forEach(listener => listener()); } };
}
async function mount(element) {
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  await act(async () => root.render(element));
  const unmount = async () => { await act(async () => root.unmount()); node.remove(); };
  cleanups.push(unmount);
  return { node, click: async label => {
    const button = [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label || item.textContent.trim() === label);
    expect(button, label).toBeTruthy(); await act(async () => button.click());
  } };
}
function studioFixture() {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const active = { sessionId: 'synthetic-session', characterId: '', presetId: 'synthetic-creator' };
  const model = Object.assign(store({ status: 'ready', active, reference: {}, error: '', items: [
    { ...active, title: '合成对话', updatedAt: Date.now(), pinned: false, pinIndex: -1 },
  ] }), {
    restoreRecent: vi.fn(async () => active), release: vi.fn(), create: vi.fn(async () => active), open: vi.fn(async () => active),
    selectCharacter: vi.fn(async characterId => { model.publish({ ...model.getSnapshot(), active: { ...active, characterId } }); }),
  });
  const view = {
    renderLayout: ({ mainPanel }) => mainPanel,
    characters: store({ collection: { groups: ['合成分组'], items: [{ id: 'synthetic-character', name: '合成角色', group: '合成分组', avatar: '' }] } }),
    creatorStudio: { sessions: model },
    renderCreatorStudioConversation: vi.fn(({ props }) => <div>
      <div data-native-studio>{props.title}</div>
      <button onClick={props.onCreate}>新建工作室对话</button>
      <button onClick={props.onSelectCharacter}>选择角色</button>
    </div>),
  };
  return { model, view };
}
describe('Desktop creator studio', () => {
  it('restores the resident conversation directly and releases it on exit', async () => {
    const { model, view } = studioFixture();
    const f = await mount(<MainPageContext.Provider value={view}><CreatorStudioPage /></MainPageContext.Provider>);
    expect(model.restoreRecent).toHaveBeenCalledOnce();
    expect(f.node.querySelector('[data-native-studio]').textContent).toBe('合成对话');
    expect(view.renderCreatorStudioConversation.mock.calls[0][0].component.name).toBe('CreatorStudioConversation');
    await f.click('选择角色');
    await f.click('选择角色 合成角色');
    expect(model.selectCharacter).toHaveBeenCalledWith('synthetic-character');
    expect(document.querySelector('[role=dialog]')).toBeNull();
    await f.click('新建工作室对话');
    expect(model.create).toHaveBeenCalledWith('synthetic-character');
    expect(model.restoreRecent).toHaveBeenCalledOnce();
    expect(model.release).not.toHaveBeenCalled();
    await cleanups.pop()();
    expect(model.release).toHaveBeenCalledOnce();
  });
});

describe('Desktop preset manager categories', () => {
  it('keeps the purpose switch inside the groups sidebar and changes category without activating a preset', async () => {
    const catalog = { activePresetIds: { roleplay: 'synthetic-roleplay', creator: 'synthetic-creator' }, groups: [], presets: [
      { id: 'synthetic-roleplay', purpose: 'roleplay', name: '合成对话预设', profile: { authorName: '' }, libraryGroupId: '' },
      { id: 'synthetic-creator', purpose: 'creator', name: '合成创作预设', profile: { authorName: '' }, libraryGroupId: '' },
    ] };
    const model = Object.assign(store({ status: 'ready', catalog, error: '' }), { refresh: vi.fn(async () => catalog), activate: vi.fn() });
    const f = await mount(<PresetManagerWindow presetCatalog={model} />);
    const categories = f.node.querySelector('[aria-label="预设分类"]');
    expect(categories.closest('.preset-manager-groups')).toBeTruthy();
    expect(f.node.querySelector('.preset-manager-grid').textContent).toContain('合成对话预设');
    await f.click('创作预设');
    expect(f.node.querySelector('.preset-manager-grid').textContent).toContain('合成创作预设');
    expect(f.node.querySelector('.preset-manager-grid').textContent).not.toContain('合成对话预设');
    expect(model.activate).not.toHaveBeenCalled();
  });
});
