// @vitest-environment jsdom
import React, { act, memo } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots';
import { expect, it, vi } from 'vitest';
import { dshClientRequire } from '../../../../tests/helpers/dshClientPlugin.js';

it.each(['creator-studio', 'roleplay', 'creator-stats'])('preserves native memoization and current child routing in the %s projection', async variant => {
  const composer = variant === 'creator-stats';
  const feature = composer ? 'creator-studio' : variant;
  let registration;
  runInNewContext(readFileSync(`packages/client/features/dsh-client-${feature}/src/client.js`, 'utf8'), {
    window: { __ModuleLoader__: { load: value => { registration = value; } } },
  });
  const slots = new SlotCore(), cleanups = [];
  slots.inject = (name, install) => {
    let dispose;
    const sync = () => { dispose?.(); dispose = slots.spec(name) ? install() : undefined; };
    const stop = slots.subscribeDeclaration(name, sync); sync();
    cleanups.push(() => { stop(); dispose?.(); });
  };
  const studio = feature === 'creator-studio';
  const source = composer ? 'conversation.composer.bar' : studio ? 'conversation.input.model' : 'conversation.view';
  const target = composer ? 'eleckoi.creator-studio.composer.bar' : studio ? 'eleckoi.creator-studio.input.model' : 'eleckoi.roleplay.session.view';
  const rootRelease = slots.register({ name: 'root', children: {
    'eleckoi.creator-studio.conversation': { kind: 'single', scope: 'root' },
    'eleckoi.roleplay': { kind: 'chain', scope: 'root' },
    'conversation.session': { kind: 'single', scope: 'session' },
    'conversation.session.header': { kind: 'single', scope: 'session' },
    'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' },
  } }, () => null);
  let studioSessions;
  registration.factory(name => name === 'react' ? React : dshClientRequire(name)).apply({
    slots, remote: {}, sessions: {}, get() {}, provide(name, value) { if (name === 'eleckoiCreatorStudio') studioSessions = value.sessions; }, effect() {},
    eleckoiConversations: {},
  });
  const keep = options => { const dispose = slots.register(options, () => null); cleanups.push(dispose); };
  keep({ name: 'conversation.session', children: { 'conversation.view': { kind: 'list', scope: 'session' } } });
  if (!composer) keep({ name: 'conversation.composer.bar', children: { 'conversation.input.model': { kind: 'single', scope: 'session' } } });
  const renders = vi.fn(), childOwner = { toolName: 'synthetic-unrelated-tool', value: 'original' };
  let nativeProps;
  const Native = memo(props => { renders(); nativeProps = props;
    return <span>{composer ? props.useProjection('sessionStats')?.steps : 'native contribution'}</span>; });
  const releaseNative = slots.register({ name: source, ...(studio ? {} : { id: 'synthetic-view' }),
    children: { 'synthetic-child': { kind: 'single', scope: 'session' } } }, Native);
  await Promise.resolve();
  const Bridge = slots.entriesOfSlot(target)[0].component;
  const renderSlot = vi.fn(() => 'first'), renderSlotChain = vi.fn(() => 'chain'), useProjection = () => undefined;
  const stable = { renderSlot, renderSlotChain, useProjection, sessionId: 'synthetic' };
  const node = document.createElement('div'); document.body.append(node); const root = createRoot(node);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    for (let i = 0; i < 8; i++) await act(() => root.render(<Bridge {...stable} />));
    expect(renders).toHaveBeenCalledTimes(1);
    if (composer) {
      await act(() => studioSessions.publish({ items: [{ sessionId: 'catalog-only' }] }));
      await act(() => studioSessions.publish({ retainedStats: { sessionId: 'other', values: { sessionStats: { steps: 7 } } } }));
      expect(renders).toHaveBeenCalledTimes(1);
      await act(() => studioSessions.publish({ retainedStats: { sessionId: 'synthetic', values: { sessionStats: { steps: 3 } } } }));
      expect(node.textContent).toBe('3');
      await act(() => studioSessions.publish({ retainedStats: null }));
      expect(node.textContent).toBe('');
    }
    const beforeReplacement = renders.mock.calls.length;
    nativeProps.renderSlot('synthetic-child', childOwner, { only: 'extension' });
    expect(renderSlot).toHaveBeenCalledWith(studio ? 'eleckoi.creator-studio.synthetic-child' : 'eleckoi.roleplay.view.synthetic-child', childOwner, { only: 'extension' });
    const replacement = vi.fn(() => 'replacement');
    await act(() => root.render(<Bridge {...stable} renderSlot={replacement} />));
    expect(renders).toHaveBeenCalledTimes(beforeReplacement + 1);
    expect(nativeProps.renderSlot('synthetic-child', childOwner)).toBe('replacement');
    expect(replacement).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount()); node.remove(); vi.unstubAllGlobals();
    releaseNative(); for (const dispose of cleanups.reverse()) dispose(); rootRelease();
  }
});

function loadWindowedFlow() {
  let registration, services;
  runInNewContext(readFileSync('packages/client/features/dsh-client-roleplay-window/src/client.js', 'utf8'), {
    ResizeObserver: class {},
    window: { innerHeight: 754, __ModuleLoader__: { load: value => { registration = value; } } },
  });
  registration.factory(() => React).apply({ provide: (_name, value) => { services = value; } });
  return services.Flow;
}

it('windows grouped history and retains the opening and visible rows through regeneration', async () => {
  const Flow = loadWindowedFlow();
  const nodeStore = new Map();
  const useChat = select => select({ nodes: nodeStore });
  const renderSlot = name => name === 'conversation.chat.before'
    ? <iframe title="开场白富消息" srcDoc="<p>开场白</p>" /> : null;
  function NativeFlow({ entries, renderSlot: render }) {
    return <>
      {render('conversation.chat.before', {})}
      {entries.map(entry => <div key={entry.key} data-chat-flow-key={entry.key} />)}
    </>;
  }
  const prefix = { kind: 'node', key: 'retained-user' };
  const prior = { kind: 'group', key: 'prior-reply' };
  const replacement = { kind: 'group', key: 'replacement-reply' };
  const history = Array.from({ length: 70 }, (_, index) => ({ kind: 'group', key: `old-reply-${index + 1}` }));
  const groups = new Map(history.map(({ key }, index) => [key, {
    data: { turn: index + 1 },
    members: [{ key: `${key}-assistant`, groupPart: 'reasoning' }, { key: `${key}-assistant`, groupPart: 'response' }],
  }]));
  const useChatGroup = (key, select) => select(groups.get(key));
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const update = entries => act(() => root.render(<Flow NativeFlow={NativeFlow} entries={entries} useChat={useChat}
    useChatGroup={useChatGroup} renderSlot={renderSlot} pendingInputs={[]} />));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await update([prefix, prior]);
    const opening = node.querySelector('iframe');
    const user = node.querySelector('[data-chat-flow-key="retained-user"]');
    expect(opening).not.toBeNull();
    expect(user).not.toBeNull();
    for (const entries of [[prefix], [prefix, replacement]]) {
      await update(entries);
      expect(node.querySelectorAll('iframe')).toHaveLength(1);
      expect(node.querySelector('iframe')).toBe(opening);
      expect(node.querySelector('[data-chat-flow-key="retained-user"]')).toBe(user);
      expect([...node.querySelectorAll('[data-chat-flow-key]')].map(row => row.dataset.chatFlowKey)).toEqual(entries.map(entry => entry.key));
    }
    for (const tail of [[prefix, prior], [prefix], [prefix, replacement]]) {
      const entries = [...history, ...tail];
      await update(entries);
      const rows = [...node.querySelectorAll('[data-chat-flow-key]')];
      expect(rows.map(row => row.dataset.chatFlowKey)).toEqual(entries.map(entry => entry.key));
      expect(rows.filter(row => !row.hasAttribute('data-roleplay-window-placeholder')).length).toBeLessThan(12);
      const first = rows[0];
      expect(first.dataset).toMatchObject({ chatGroupKey: 'old-reply-1', chatAnchorKey: 'group:old-reply-1', chatTurn: '1' });
      expect([...first.children].map(child => child.dataset.chatAnchorKey)).toEqual([
        '["old-reply-1-assistant","reasoning"]', 'old-reply-1-assistant',
      ]);
      expect(node.querySelector('iframe')).toBe(opening);
      expect(node.querySelector('[data-chat-flow-key="retained-user"]')).toBe(user);
    }
  } finally {
    await act(() => root.unmount());
    node.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps long reply process groups mounted and reveals history after focus returns to the process button', async () => {
  const Flow = loadWindowedFlow();
  const nodes = new Map(), groups = new Map(), positions = new Map();
  let offset = 0;
  const entries = Array.from({ length: 70 }, (_, i) => {
    const turn = i + 1;
    return ['user', 'turn-process', 'group', 'turn-tail'].map(kind => {
      const key = `${turn}-${kind}`;
      const height = kind === 'user' ? 100 : kind === 'turn-process' ? (turn === 70 ? 5000 : 400) : 0;
      positions.set(key, { turn, top: offset, bottom: offset + height });
      offset += height;
      if (kind === 'group') groups.set(key, { data: { turn }, members: [] });
      else nodes.set(key, { kind, location: { kind: 'turn', turn: { turn } } });
      return { kind: kind === 'group' ? 'group' : 'node', key };
    });
  }).flat();
  const renders = vi.fn();
  function NativeFlow({ entries }) {
    renders();
    return entries.map(({ key }) => <div key={key} data-chat-flow-key={key} data-chat-turn={positions.get(key).turn}>
      {nodes.get(key)?.kind === 'turn-process' ? <button>查看过程</button> : key}
    </div>);
  }
  const scroller = document.createElement('div');
  scroller.className = 'chat-panel';
  scroller.dataset.conversationScroll = '';
  Object.defineProperty(scroller, 'clientHeight', { value: 750 });
  document.body.append(scroller);
  const root = createRoot(scroller);
  const row = key => scroller.querySelector(`[data-chat-flow-key="${key}"]`);
  let frame;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', callback => { frame = callback; return 1; });
  const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    const box = positions.get(this.dataset.chatFlowKey);
    return box ? { top: box.top - scroller.scrollTop, bottom: box.bottom - scroller.scrollTop } : { top: 0 };
  });
  const scroll = async top => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event('scroll'));
    await act(() => frame());
  };
  try {
    await act(() => root.render(<Flow NativeFlow={NativeFlow} entries={entries} useChat={select => select({ nodes })}
      useChatGroup={(key, select) => select(groups.get(key))} renderSlot={() => null} />));
    await scroll(positions.get('70-turn-process').top);
    expect(row('70-group').textContent).toBe('70-group');
    const button = row('70-turn-process').querySelector('button');
    await scroll(offset - 750);
    expect(row('70-user').textContent).toBe('70-user');
    expect(row('1-user').textContent).toBe('');
    expect(row('70-turn-process').querySelector('button')).toBe(button);
    renders.mockClear();
    measure.mockClear();
    for (let i = 1; i <= 5; i++) await scroll(offset - 750 - i);
    expect(renders).not.toHaveBeenCalled();
    expect(measure.mock.calls.length).toBeLessThanOrEqual(5 * (1 + 2 * Math.ceil(Math.log2(entries.length + 1))));
    button.focus();
    expect(document.activeElement).toBe(button);
    await scroll(0);
    expect(row('1-user').textContent).toBe('1-user');
    expect(row('69-user').textContent).toBe('');
  } finally {
    await act(() => root.unmount());
    measure.mockRestore();
    scroller.remove();
    vi.unstubAllGlobals();
  }
});
