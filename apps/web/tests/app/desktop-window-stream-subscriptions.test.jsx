// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MainWindow } from '../../src/app/windows/MainWindow.jsx';

const fixture = vi.hoisted(() => ({ chat: null, updates: null }));
vi.mock('../../src/app/hooks/useChatClient.js', () => ({ useChatClient: () => fixture.chat }));
vi.mock('../../src/app/hooks/useWindowAppearance.js', () => ({ useWindowAppearance: () => ({}) }));
vi.mock('../../src/modules/chat/index.js', () => ({ ChatBackgroundModal: () => null, HistoryModal: () => null }));
vi.mock('../../src/modules/updates/index.js', () => ({ AppUpdateController: () => null, useAppUpdates: () => fixture.updates }));

it('holds one desktop menu and host error subscription while the chat publishes new text', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const stopMenu = vi.fn(), stopHost = vi.fn();
  const menu = { subscribe: vi.fn(() => stopMenu) };
  const host = { subscribeFailure: vi.fn(() => stopHost) };
  vi.stubGlobal('dshDesktop', { menu, host });
  const notify = vi.fn(), firstSection = vi.fn(), latestSection = vi.fn();
  fixture.chat = { activeSection: 'messages', setActiveSection: firstSection, notify, messages: [] };
  fixture.updates = { check: vi.fn(async () => {}) };
  const navigation = { items: [], productPanelIds: ['messages', 'settings'] };
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const render = () => act(() => root.render(<MainWindow navigation={navigation} nativeFrame={<div />} />));
  try {
    await render();
    for (const content of ['正在', '正在出', '正在出字']) {
      fixture.chat = { ...fixture.chat, messages: [{ content }], setActiveSection: latestSection };
      await render();
    }
    expect(menu.subscribe).toHaveBeenCalledTimes(1);
    expect(host.subscribeFailure).toHaveBeenCalledTimes(1);
    expect(stopMenu).not.toHaveBeenCalled();
    expect(stopHost).not.toHaveBeenCalled();
    await act(() => menu.subscribe.mock.calls[0][0]('about'));
    expect(latestSection).toHaveBeenCalledExactlyOnceWith('settings');
    expect(firstSection).not.toHaveBeenCalled();
    await act(() => menu.subscribe.mock.calls[0][0]('check-updates'));
    expect(fixture.updates.check).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  }
  expect(stopMenu).toHaveBeenCalledOnce();
  expect(stopHost).toHaveBeenCalledOnce();
});
